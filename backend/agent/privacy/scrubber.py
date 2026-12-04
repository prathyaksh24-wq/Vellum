"""Local PII detection and scrubbing before any future cloud boundary."""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from importlib.util import find_spec
import logging
import re

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Replacement:
    label: str
    value: str
    token: str


@dataclass(frozen=True)
class PIIDetection:
    label: str
    value: str
    start: int
    end: int
    score: float = 1.0
    source: str = "regex"


_LABEL_PRIORITY = {
    "SECRET": 100,
    "CRYPTO_KEY": 95,
    "CREDIT_CARD": 92,
    "GOVERNMENT_ID": 90,
    "ADDRESS": 75,
    "EMAIL": 70,
    "PHONE": 65,
    "ORGANIZATION": 60,
    "PERSON": 55,
    "LOCATION": 50,
    "NETWORK_ID": 45,
    "FINANCIAL_ID": 45,
}

_ENTITY_LABELS = {
    "EMAIL_ADDRESS": "EMAIL",
    "PHONE_NUMBER": "PHONE",
    "US_SSN": "GOVERNMENT_ID",
    "US_PASSPORT": "GOVERNMENT_ID",
    "US_DRIVER_LICENSE": "GOVERNMENT_ID",
    "IN_PAN": "GOVERNMENT_ID",
    "IN_AADHAAR": "GOVERNMENT_ID",
    "CREDIT_CARD": "CREDIT_CARD",
    "CRYPTO": "CRYPTO_KEY",
    "IBAN_CODE": "FINANCIAL_ID",
    "US_BANK_NUMBER": "FINANCIAL_ID",
    "IP_ADDRESS": "NETWORK_ID",
    "PERSON": "PERSON",
    "LOCATION": "LOCATION",
    "ORGANIZATION": "ORGANIZATION",
}

_NAME_STOPWORDS = {
    "Agent",
    "Amazon",
    "April",
    "August",
    "Books",
    "Contact",
    "Created",
    "December",
    "February",
    "Friday",
    "January",
    "July",
    "June",
    "March",
    "Monday",
    "November",
    "October",
    "Pitfalls",
    "Procedure",
    "Quick",
    "Reference",
    "Run",
    "Saturday",
    "September",
    "Sports",
    "Sunday",
    "Thursday",
    "Tool",
    "Tuesday",
    "Verification",
    "When",
    "Wednesday",
}


# A labelled value that is code, not a credential: an attribute of self/cls/this,
# or a call or subscript (token = self._alias(...), password = get_password(),
# secret = os.environ["X"]). Code diffs and PR reviews are full of these.
_NOT_CODE = r"(?!(?:self|cls|this)\.)(?![A-Za-z_][A-Za-z0-9_.]*\s*[(\[])"


class PrivacyScrubber:
    regex_patterns = (
        # Unambiguous credential labels block any real-looking value. A CSS custom
        # property ("--light") is never a credential.
        ("SECRET", re.compile(
            r"\b(?:api[_ -]?key|access[_ -]?token|auth[_ -]?token|secret[_ -]?key|client[_ -]?secret|password|passwd|secret)\b"
            r"\s*[:=]\s*[\"']?(?!--)" + _NOT_CODE + r"[^\s\"',;]{4,}", re.I), 1.0),
        # "token" alone is common prose (theme tokens, token counts): its value must
        # look like a credential, long and with a digit.
        ("SECRET", re.compile(
            r"\b(?:bearer|token)\b\s*[:=]?\s*[\"']?(?!--)" + _NOT_CODE + r"(?=[A-Za-z0-9_\-./+=~]*\d)(?=[A-Za-z0-9_\-./+=~]*[A-Za-z])"
            r"[A-Za-z0-9_\-./+=~]{20,}", re.I), 1.0),
        # "token=<value>" names its value outright; CSS variables (--light) and counts are not secrets.
        ("SECRET", re.compile(
            r"\btoken\b\s*[:=]\s*[\"']?(?!--)" + _NOT_CODE + r"(?=[A-Za-z0-9_\-./+=~]*[A-Za-z])[A-Za-z0-9_\-./+=~]{8,}", re.I), 1.0),
        # Well-known credential formats, labelled or not.
        ("SECRET", re.compile(
            r"\b(?:sk-(?:proj-|or-v1-|ant-)?[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}"
            r"|xox[abprs]-[A-Za-z0-9-]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35})\b"), 1.0),
        ("CRYPTO_KEY", re.compile(r"\b(?:seed phrase|private key)\b\s*[:=]?\s*(?:\S+\s*){3,24}", re.I), 1.0),
        ("EMAIL", re.compile(r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", re.I), 0.95),
        ("CREDIT_CARD", re.compile(r"\b(?:\d[ -]*){13,19}\b"), 0.85),
        ("PHONE", re.compile(r"(?<!\w)(?:\+?\d[\d .()-]{8,}\d)\b"), 0.85),
        ("GOVERNMENT_ID", re.compile(r"\b\d{3}-\d{2}-\d{4}\b"), 0.95),
        ("GOVERNMENT_ID", re.compile(r"\b\d{4}\s?\d{4}\s?\d{4}\b"), 0.9),
        ("GOVERNMENT_ID", re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b"), 0.9),
        (
            "GOVERNMENT_ID",
            re.compile(
                r"\b(?:passport|driver'?s license|aadhaar|pan|ssn|social security|tax id|employee id)\b\s*(?:[:#-]\s*|\b(?:number|id)\b\s*[:#-]?\s*|(?=[A-Z0-9-]*\d))[A-Z0-9-]{4,}\b"
                r"|\baccount(?:\s+(?:number|id))?\b\s*(?:[:#-]\s*)?(?=[A-Z0-9-]*\d)[A-Z0-9-]{4,}\b",
                re.I,
            ),
            0.9,
        ),
        (
            "ADDRESS",
            re.compile(
                r"\b\d{1,6}[A-Za-z]?\s+[A-Za-z0-9 ,'-]{2,80}\s+(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr|boulevard|blvd|way|court|ct|circle|cir|place|pl|terrace|ter|road)\b(?:[, ]+[A-Za-z .'-]+){0,3}(?:\s+\d{5}(?:-\d{4})?)?",
                re.I,
            ),
            0.8,
        ),
        (
            "ADDRESS",
            re.compile(
                r"\b(?:flat|apt|apartment|suite|unit|house)\s*[A-Z0-9-]+[, ]+[A-Za-z0-9 .,'-]{2,80}\s+(?:road|rd|street|st|lane|ln|avenue|ave)\b",
                re.I,
            ),
            0.8,
        ),
        (
            "ORGANIZATION",
            re.compile(
                r"\b[A-Z][A-Za-z0-9&.'-]*(?:\s+[A-Z][A-Za-z0-9&.'-]*){0,5}\s+(?:Inc|LLC|Ltd|Limited|Corp|Corporation|Company|Co|University|College|Bank|Labs|Technologies|Systems)\b\.?",
            ),
            0.75,
        ),
        (
            "PERSON",
            re.compile(r"\b(?!Agent\b|Amazon\b|Books\b|Contact\b|Email\b|Call\b|Meet\b|Message\b|Sports\b)[A-Z][a-z]{2,}\s+[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,})?\b"),
            0.65,
        ),
    )

    def analyze(self, text: str) -> list[PIIDetection]:
        value = text or ""
        if not value:
            return []

        detections = [*self._presidio_detections(value), *self._regex_detections(value)]
        return _select_non_overlapping(detections)

    def scrub(self, text: str) -> tuple[str, list[Replacement]]:
        clean = text or ""
        detections = self.analyze(clean)
        return _apply_detections(clean, detections)

    def scrub_regex(self, text: str) -> tuple[str, list[Replacement]]:
        """Fast deterministic scrubbing for routing metadata and previews.

        Full prompt-bound content must continue to use ``scrub`` so Presidio is
        included. This lighter method is for small local maps that help the
        agent select which fully protected document to read next.
        """

        clean = text or ""
        return _apply_detections(clean, _select_non_overlapping(self._regex_detections(clean)))

    def _regex_detections(self, text: str) -> list[PIIDetection]:
        detections: list[PIIDetection] = []
        for label, pattern, score in self.regex_patterns:
            for match in pattern.finditer(text):
                value = match.group(0).strip()
                if label == "CREDIT_CARD" and not _looks_like_credit_card(text, match):
                    continue
                if not value or (label == "PERSON" and _looks_like_false_name(value)):
                    continue
                detections.append(
                    PIIDetection(
                        label=label,
                        value=value,
                        start=match.start(),
                        end=match.end(),
                        score=score,
                    )
                )
        return detections
    def _presidio_detections(self, text: str) -> list[PIIDetection]:
        analyzer = _get_presidio_analyzer()
        if analyzer is None:
            return []
        try:
            results = analyzer.analyze(text=text, language="en", score_threshold=0.45)
        except Exception as exc:
            logger.debug("Presidio analysis skipped: %s", exc)
            return []

        detections: list[PIIDetection] = []
        for result in results:
            entity_type = getattr(result, "entity_type", "")
            label = _ENTITY_LABELS.get(str(entity_type), str(entity_type) or "PII")
            start = int(getattr(result, "start", 0))
            end = int(getattr(result, "end", 0))
            if start >= end:
                continue
            detections.append(
                PIIDetection(
                    label=label,
                    value=text[start:end],
                    start=start,
                    end=end,
                    score=float(getattr(result, "score", 0.0) or 0.0),
                    source="presidio",
                )
            )
        return detections


_DATE_IN_NUMBER = re.compile(r"(?<!\d)(?:19|20)\d{2}-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?(?!\d)")


_CARD_ISSUER = re.compile(
    r"^(?:4\d{12}(?:\d{3}){0,2}"                      # Visa 13, 16, 19
    r"|(?:5[1-5]\d{2}|222[1-9]|22[3-9]\d|2[3-6]\d{2}|27[01]\d|2720)\d{12}"  # Mastercard 16
    r"|3[47]\d{13}"                                   # American Express 15
    r"|3(?:0[0-5]|[68]\d)\d{11,16}"                   # Diners Club 14-19
    r"|35(?:2[89]|[3-8]\d)\d{12,15}"                  # JCB 16-19
    r"|6(?:011|5\d{2}|4[4-9]\d)\d{12,15}"             # Discover 16-19
    r"|(?:60|65|81|82|508)\d{14}"                     # RuPay 16
    r"|62\d{14,17}"                                   # UnionPay 16-19
    r"|(?:5[06-9]|6\d)\d{10,17})$"                    # Maestro 12-19
)


def _looks_like_credit_card(text: str, match: re.Match[str]) -> bool:
    prefix = text[max(0, match.start() - 64):match.start()]
    if _ends_with_isbn_label(prefix):
        return False
    digits = re.sub(r"\D", "", match.group(0))
    if not 13 <= len(digits) <= 19 or len(set(digits)) == 1:
        return False
    # Dates and date ranges ("2024-10-07 2029-10") are not card numbers, even
    # when their digits happen to pass the Luhn check (about 1 in 10 do).
    if _DATE_IN_NUMBER.search(match.group(0)):
        return False
    # Real card numbers start with an issuer prefix of the right length; Luhn alone
    # lets about 1 in 10 timestamps and ids through.
    if not _CARD_ISSUER.match(digits):
        return False
    checksum = 0
    parity = len(digits) % 2
    for index, character in enumerate(digits):
        value = int(character)
        if index % 2 == parity:
            value *= 2
            if value > 9:
                value -= 9
        checksum += value
    return checksum % 10 == 0


def _ends_with_isbn_label(value: str) -> bool:
    candidate = value.rstrip()
    if candidate.endswith(":"):
        candidate = candidate[:-1].rstrip()
    folded = candidate.casefold()
    for label in ("isbn", "isbn-10", "isbn-13"):
        if not folded.endswith(label):
            continue
        start = len(folded) - len(label)
        return start == 0 or not (folded[start - 1].isalnum() or folded[start - 1] == "_")
    return False


def _apply_detections(clean: str, detections: list[PIIDetection]) -> tuple[str, list[Replacement]]:
    replacements: list[Replacement] = []
    label_counts: dict[str, int] = {}

    tokens_by_span: dict[tuple[int, int], str] = {}
    for detection in detections:
        label_counts[detection.label] = label_counts.get(detection.label, 0) + 1
        token = f"[{detection.label}_{label_counts[detection.label]}]"
        replacements.append(Replacement(detection.label, detection.value, token))
        tokens_by_span[(detection.start, detection.end)] = token

    for detection in sorted(detections, key=lambda item: item.start, reverse=True):
        token = tokens_by_span[(detection.start, detection.end)]
        clean = f"{clean[:detection.start]}{token}{clean[detection.end:]}"

    return clean, replacements


@lru_cache(maxsize=1)
def _get_presidio_analyzer():
    # Check the optional language model before importing Presidio. Importing
    # the NLP stack takes several seconds on Windows even though Presidio
    # cannot be used without this model and would immediately fall back.
    if find_spec("en_core_web_lg") is None:
        logger.warning(
            "Presidio spaCy model is not installed; using deterministic regex PII fallback."
        )
        return None
    try:
        from presidio_analyzer import AnalyzerEngine
        from presidio_analyzer.nlp_engine import NlpEngineProvider
    except ImportError:
        return None

    nlp_configuration = {
        "nlp_engine_name": "spacy",
        "models": [{"lang_code": "en", "model_name": "en_core_web_lg"}],
    }
    try:
        provider = NlpEngineProvider(nlp_configuration=nlp_configuration)
        return AnalyzerEngine(nlp_engine=provider.create_engine(), supported_languages=["en"])
    except Exception as exc:
        logger.warning("Presidio unavailable; using deterministic regex PII fallback: %s", exc)
        return None


def _select_non_overlapping(detections: list[PIIDetection]) -> list[PIIDetection]:
    ranked = sorted(
        detections,
        key=lambda item: (
            -_LABEL_PRIORITY.get(item.label, 0),
            -(item.end - item.start),
            -item.score,
            item.start,
        ),
    )
    selected: list[PIIDetection] = []
    occupied: list[range] = []
    for detection in ranked:
        span = range(detection.start, detection.end)
        if any(_overlaps(span, existing) for existing in occupied):
            continue
        selected.append(detection)
        occupied.append(span)
    return sorted(selected, key=lambda item: item.start)


def _overlaps(left: range, right: range) -> bool:
    return left.start < right.stop and right.start < left.stop


def _looks_like_false_name(value: str) -> bool:
    words = value.split()
    return any(word in _NAME_STOPWORDS for word in words)
