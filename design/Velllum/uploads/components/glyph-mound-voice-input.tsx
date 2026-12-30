"use client"

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react"

export type GlyphMoundVariant = "glyph" | "dots"

/**
 * Vellum's real dictation. In this mode only the mound and the flying grains
 * are drawn, over the composer's own text field. Without it the component
 * plays its scripted take in its own card.
 */
export interface GlyphMoundLive {
  state: "listening" | "thinking" | "done"
  /** The recognized words so far, already at the end of the editor. */
  transcript?: string
  paused?: boolean
  editor?: () => HTMLElement | null | undefined
}

export interface GlyphMoundVoiceInputProps {
  /** "glyph": the mound is drawn in shimmering monospace characters. "dots": a dot matrix whose dot size follows the level. */
  variant?: GlyphMoundVariant
  /** The words the input "hears". They fly out of the mound and land in order. Split on ordinary spaces only, so a no-break space keeps two words together. */
  phrase?: string
  /** Shown while the field is empty. */
  placeholder?: string
  /** Shown from the tap until the first word lands. */
  listeningLabel?: string
  /** Loop the whole take (tap, dictate, think, clear) without interaction. */
  autoPlay?: boolean
  /** Height of the stage the card is centred in. */
  height?: string | number
  className?: string
  /** Called once a take finishes, with the full transcript. */
  onTranscript?: (text: string) => void
  live?: GlyphMoundLive
}

type Phase = "idle" | "listening" | "thinking" | "done" | "clearing"

// #region timeline
// All times are seconds on the component's own clock (it pauses off-screen).
// Measured frame by frame on the 60 fps reference: tap at 0.55 s, first words
// leave the mound 1.4 s after the tap, a word every 0.3 s, "thinking" 0.3 s
// after the last word leaves, the mic back 2.3 s later, the text held 3.1 s,
// a 0.02 s left-to-right stagger on the blur-out, and the placeholder 0.45 s
// after the last word is gone.
export const T = {
  firstWord: 1.4,
  perWord: 0.3,
  flight: 0.62,
  resolve: 0.5,
  thinkAfter: 0.3,
  think: 2.3,
  hold: 3.1,
  clearStagger: 0.02,
  clearDur: 0.4,
  emptyGap: 0.45,
  restBeforeTap: 1.0,
}

export interface Timeline {
  preClear: boolean
  tap: number
  spawns: number[]
  /** When the mound starts to sink: it settles while the last words are still in flight. */
  fall: number
  think: number
  done: number
  clear: number
  placeholder: number
  next: number
}

export function clearSpan(words: number) {
  return (words - 1) * T.clearStagger + T.clearDur
}

export function makeTimeline(words: number, tap: number, preClear: boolean, loop: boolean): Timeline {
  const spawns = Array.from({ length: words }, (_, i) => tap + T.firstWord + i * T.perWord)
  const last = spawns[spawns.length - 1] ?? tap + T.firstWord
  const think = last + T.thinkAfter
  const done = think + T.think
  const clear = loop ? done + T.hold : Infinity
  const placeholder = clear + clearSpan(words) + T.emptyGap
  return { preClear, tap, spawns, fall: think - 0.9, think, done, clear, placeholder, next: placeholder + T.restBeforeTap }
}

export function phaseAt(tl: Timeline, t: number): Phase {
  if (t < tl.tap) return tl.preClear ? "clearing" : "idle"
  if (t < tl.think) return "listening"
  if (t < tl.done) return "thinking"
  if (t < tl.clear) return "done"
  if (t < tl.placeholder) return "clearing"
  return "idle"
}

/** Squeeze the words still to come into a quick burst (the user pressed stop). */
export function stopEarly(tl: Timeline, t: number, loop: boolean): Timeline {
  if (t < tl.tap || t >= tl.think) return tl
  const spawns = tl.spawns.map((s, i) => {
    if (s <= t) return s
    const k = tl.spawns.slice(0, i).filter((x) => x > t).length
    return t + 0.05 + k * 0.07
  })
  const last = spawns[spawns.length - 1]
  const think = Math.max(t + 0.05, last + 0.15)
  const done = think + T.think
  const clear = loop ? done + T.hold : Infinity
  const placeholder = clear + clearSpan(spawns.length) + T.emptyGap
  return { ...tl, spawns, fall: Math.min(tl.fall, t), think, done, clear, placeholder, next: placeholder + T.restBeforeTap }
}

/** A live take listens until the recorder stops. */
export function liveTimeline(): Timeline {
  return { preClear: false, tap: 0.12, spawns: [], fall: Infinity, think: Infinity, done: Infinity, clear: Infinity, placeholder: Infinity, next: Infinity }
}

/** Move a live take along. New words leave the mound as they arrive; stop sinks the mound. */
export function advanceLive(tl: Timeline, t: number, state: GlyphMoundLive["state"], words: number): Timeline {
  if (tl.done !== Infinity) return tl
  const at = Math.max(t, tl.tap)
  const spawns = tl.spawns.slice(0, words)
  const gap = Math.min(0.07, (state === "done" ? 0.6 : 0.5) / Math.max(1, words - spawns.length))
  let next = Math.max(at + 0.02, (spawns[spawns.length - 1] ?? -1) + gap)
  for (; spawns.length < words; next += gap) spawns.push(next)
  if (state === "listening") return { ...tl, spawns }
  // Stopping shows every word at once.
  for (let i = 0; i < spawns.length; i++) spawns[i] = Math.min(spawns[i], at - T.flight - T.resolve)
  const stopped = { ...tl, spawns, ...(tl.think === Infinity ? { fall: at, think: at + 0.05 } : {}) }
  if (state === "thinking") return stopped
  const last = spawns[spawns.length - 1]
  return { ...stopped, done: Math.max(stopped.think, last === undefined ? at : last + T.flight) + 0.15 }
}
// #endregion

// Cheap stable hash noise in [0, 1) for per-cell flicker.
const hn = (a: number, b: number, c: number) => {
  const s = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453
  return s - Math.floor(s)
}
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const smooth = (v: number) => {
  const x = clamp01(v)
  return x * x * (3 - 2 * x)
}

// Character tiers by level, densest last. Matches the reference's mix: sparse
// punctuation around the edge, letters on the flanks, heavy glyphs in the core.
const TIER_FAINT = ".,:;~-=+'"
const TIER_LOW = "()/|1?ijltfrxvnuczj"
const TIER_MID = "JUYXCLQ0Zmwqpdbkhao"
const TIER_HIGH = "*#%&8$BMW@"

function pickChar(v: number) {
  const tier = v < 0.12 ? TIER_FAINT : v < 0.38 ? TIER_LOW : v < 0.62 ? TIER_MID : TIER_HIGH
  return tier[(Math.random() * tier.length) | 0]
}

/** Ranges of the last `count` words in an editor, where dictation appends them. */
export function trailingWords(editor: HTMLElement, count: number): Range[] {
  const ranges: Range[] = []
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('[contenteditable="false"]')) continue
    for (const m of (node.textContent || "").matchAll(/[^ \t\r\n]+/g)) {
      const range = document.createRange()
      range.setStart(node, m.index!)
      range.setEnd(node, m.index! + m[0].length)
      ranges.push(range)
    }
  }
  return count ? ranges.slice(-count) : []
}

// Words still in flight are hidden in place, so the editor's DOM is never touched.
const PENDING = "gmv-pending"
const LANDING = "gmv-landing"
const LIVE_CANVAS = 240
const highlights = () => (typeof Highlight === "undefined" ? undefined : CSS.highlights)

interface Particle {
  word: number
  born: number
  dur: number
  x0: number
  y0: number
  cx: number
  cy: number
  x1: number
  y1: number
  size: number
}

export default function GlyphMoundVoiceInput({
  variant = "glyph",
  phrase = "Remind me to send Client\u00a01 the case study, then book a quiet call with Client\u00a02 on Friday.",
  placeholder = "Tap the key and speak",
  listeningLabel = "Listening…",
  autoPlay = true,
  height = "100svh",
  className = "",
  onTranscript,
  live: liveTake,
}: GlyphMoundVoiceInputProps) {
  const isLive = !!liveTake
  const spoken = liveTake ? liveTake.transcript || "" : phrase
  const words = useMemo(() => spoken.trim().split(/[ \t\r\n]+/).filter(Boolean), [spoken])

  const cardRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wordRefs = useRef<(HTMLSpanElement | null)[]>([])
  const idlePhRef = useRef<HTMLSpanElement>(null)
  const listenPhRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  const [phase, setPhase] = useState<Phase>("idle")
  const [seconds, setSeconds] = useState(0)

  // Mutable engine state lives in one ref so the rAF loop never re-renders.
  const eng = useRef({
    clock: 0,
    tl: null as Timeline | null,
    t0: 0,
    spawned: 0,
    particles: [] as Particle[],
    chars: [] as string[],
    color: "255,255,255",
    dark: true,
    phase: "idle" as Phase,
    seconds: -1,
    reported: false,
    reduced: false,
    targets: [] as Range[],
    pending: null as Highlight | null,
  })

  const propsRef = useRef({ autoPlay, onTranscript, words, variant, liveTake })
  propsRef.current = { autoPlay, onTranscript, words, variant, liveTake }

  const begin = useCallback((preClear: boolean, tap: number) => {
    const e = eng.current
    e.t0 = e.clock
    e.tl = makeTimeline(propsRef.current.words.length, tap, preClear, propsRef.current.autoPlay)
    e.spawned = 0
    e.particles = []
    e.reported = false
  }, [])

  // Fresh take whenever the copy or the loop setting changes.
  useEffect(() => {
    if (isLive) return
    if (autoPlay) begin(false, 0.55)
    else eng.current.tl = null
  }, [autoPlay, words, begin, isLive])

  const liveState = liveTake?.state
  useLayoutEffect(() => {
    const registry = isLive ? highlights() : undefined
    if (!registry) return
    const pending = new Highlight()
    eng.current.pending = pending
    registry.set(PENDING, pending)
    registry.set(LANDING, new Highlight())
    return () => {
      eng.current.pending = null
      if (registry.get(PENDING) !== pending) return
      registry.delete(PENDING)
      registry.delete(LANDING)
    }
  }, [isLive])

  const revealLive = (t: number) => {
    const e = eng.current
    const registry = highlights()
    const landing = registry?.get(LANDING)
    if (!e.tl || !e.pending || !landing || registry?.get(PENDING) !== e.pending) return
    e.pending.clear()
    landing.clear()
    e.targets.forEach((range, i) => {
      const age = t - (e.tl!.spawns[i] + (e.reduced ? 0 : T.flight) - 0.1)
      if (age < 0) e.pending!.add(range)
      else if (age < 0.18) landing.add(range)
    })
    // The caret would otherwise wait out in front of words not yet shown.
    cardRef.current?.classList.toggle("gmv-flying", e.pending.size > 0)
  }
  useLayoutEffect(() => {
    if (!liveState) return
    const e = eng.current
    if (!e.tl) {
      e.t0 = e.clock
      e.tl = liveTimeline()
      e.spawned = 0
      e.particles = []
      e.reported = false
    }
    const t = e.clock - e.t0
    const count = propsRef.current.words.length
    e.tl = advanceLive(e.tl, t, liveState, count)
    e.spawned = Math.min(e.spawned, count)
    // Editing the text invalidates earlier ranges, so they are found again.
    const editor = propsRef.current.liveTake?.editor?.()
    if (editor && count) editor.scrollTop = editor.scrollHeight
    e.targets = editor ? trailingWords(editor, count) : []
    revealLive(t)
  }, [liveState, words])

  const onPress = () => {
    const e = eng.current
    const t = e.clock - e.t0
    const p = e.tl ? phaseAt(e.tl, t) : "idle"
    if (p === "listening" && e.tl) {
      e.tl = stopEarly(e.tl, t, propsRef.current.autoPlay)
      return
    }
    if (p === "thinking") return
    // From idle, done or mid-clear: start a take now. If words are still on
    // screen they blur out first, then the mic opens.
    const hasText = p === "done" || p === "clearing"
    begin(hasText, hasText ? clearSpan(propsRef.current.words.length) + 0.25 : 0.12)
  }

  useEffect(() => {
    const card = cardRef.current
    const canvas = canvasRef.current
    if (!card || !canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    const e = eng.current
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)")
    e.reduced = mq.matches
    const onMq = () => (e.reduced = mq.matches)
    mq.addEventListener?.("change", onMq)

    let w = 0
    let h = 0
    let dpr = 1
    const resize = () => {
      const r = card.getBoundingClientRect()
      dpr = Math.min(window.devicePixelRatio || 1, 2.5)
      // The composer's field animates its height; a canvas of fixed height,
      // anchored to the bottom, keeps the mound steady through that.
      const fixed = propsRef.current.liveTake ? LIVE_CANVAS : r.height
      if (r.width === w && fixed === h) return
      w = r.width
      h = fixed
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      canvas.style.width = w + "px"
      canvas.style.height = h + "px"
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(card)

    // The piece is always black, so the grains are always white and glow
    // additively. Never inherit the host page's text colour here: on a light
    // page that is near-black and the grains vanish into the card.
    const readColor = () => {
      e.color = "244,244,244"
      e.dark = true
      // Over the composer the grains take the field's own text colour.
      if (!propsRef.current.liveTake) return
      const rgb = getComputedStyle(card).color.match(/[\d.]+/g)?.slice(0, 3).map(Number)
      if (!rgb || rgb.length < 3) return
      e.color = rgb.join(",")
      e.dark = rgb[0] * 0.3 + rgb[1] * 0.59 + rgb[2] * 0.11 > 128
    }
    readColor()

    let visible = true
    const io = new IntersectionObserver(([en]) => (visible = en.isIntersecting))
    io.observe(card)

    let raf = 0
    let last = performance.now()
    let frame = 0

    const moundCentre = (t: number) => w * (0.52 + 0.035 * Math.sin(t * 0.9) + 0.02 * Math.sin(t * 2.3 + 1))

    // Height of the mound in px at x, before the envelope.
    const shape = (x: number, t: number, still: boolean) => {
      // A sand-pile: straight-ish flanks (the reference reads as a triangle)
      // softened by a gaussian, plus a smaller hump that wanders over it.
      const c = still ? w * 0.52 : moundCentre(t)
      const dx = Math.abs(x - c) / (w * 0.33)
      const tri = dx < 1 ? (1 - dx) ** 1.15 : 0
      const gau = Math.exp(-(((x - c) / (w * 0.15)) ** 2))
      const so = still ? w * 0.08 : w * 0.1 * Math.sin(t * 1.3 + 1)
      const sec = 0.3 * Math.exp(-(((x - c - so) / (w * 0.06)) ** 2))
      // Speech-like loudness: a syllable beat riding a slower phrase swell,
      // with a third bump that pops up on either flank now and then.
      const so2 = still ? -w * 0.12 : -w * 0.14 * Math.sin(t * 0.7 + 2)
      const third = still ? 0 : 0.22 * Math.max(0, Math.sin(t * 1.9)) * Math.exp(-(((x - c - so2) / (w * 0.05)) ** 2))
      const loud = still
        ? 1
        : 0.7 + 0.22 * (0.5 + 0.5 * Math.sin(t * 8.3)) * (0.5 + 0.5 * Math.sin(t * 2.9 + 1)) + 0.08 * Math.sin(t * 11.3 + x * 0.035)
      return ((0.6 * tri + 0.4 * gau + sec + third) / 1.05) * loud
    }

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      if (!visible || document.hidden) return
      e.clock += dt
      frame++
      if (frame % 30 === 1) readColor()

      const { autoPlay: loop, words: ws, variant: v, onTranscript: report, liveTake: take } = propsRef.current
      let tl = e.tl
      let t = e.clock - e.t0
      if (tl && loop && t >= tl.next) {
        begin(false, 0)
        tl = e.tl
        t = 0
      }

      const ph: Phase = tl ? phaseAt(tl, t) : "idle"
      if (ph !== e.phase) {
        e.phase = ph
        setPhase(ph)
        if (ph === "done" && !e.reported) {
          e.reported = true
          report?.(ws.join(" "))
        }
      }
      const secs = tl && ph === "listening" ? Math.floor(Math.max(0, t - tl.tap)) : 0
      if (secs !== e.seconds) {
        e.seconds = secs
        setSeconds(secs)
      }

      const reduced = e.reduced
      if (take && (e.pending?.size || highlights()?.get(LANDING)?.size)) revealLive(t)

      // ---- DOM: placeholders, words, button press ----------------------
      const idleOp = !tl
        ? 1
        : t < tl.tap
          ? tl.preClear ? 0 : 1 - smooth((t - (tl.tap - 0.12)) / 0.12)
          : smooth((t - tl.placeholder) / 0.4)
      const firstSpawn = tl ? tl.spawns[0] ?? tl.think : 0
      const listenOp = tl && t >= tl.tap && t < tl.think + 0.3
        ? smooth((t - tl.tap - 0.12) / 0.15) * (1 - smooth((t - firstSpawn - 0.05) / 0.3))
        : 0
      if (idlePhRef.current) idlePhRef.current.style.opacity = String(idleOp)
      if (listenPhRef.current) listenPhRef.current.style.opacity = String(listenOp)

      for (let i = 0; i < ws.length; i++) {
        const el = wordRefs.current[i]
        if (!el) continue
        let op = 0
        let blur = 0
        let lift = 0
        if (tl) {
          if (t < tl.tap) {
            if (tl.preClear) {
              const c = clamp01((t - i * T.clearStagger) / T.clearDur)
              op = 1 - c
              blur = 6 * c
            }
          } else if (t >= tl.clear) {
            const c = clamp01((t - tl.clear - i * T.clearStagger) / T.clearDur)
            op = 1 - smooth(c)
            blur = 6 * c
            lift = -3 * smooth(c)
          } else {
            const land = tl.spawns[i] + (reduced ? 0 : T.flight)
            const p = clamp01((t - land + 0.1) / T.resolve)
            op = reduced ? smooth(p * 2) : p <= 0 ? 0 : 0.3 + 0.7 * smooth(p)
            blur = reduced ? 0 : 7 * (1 - smooth(p))
          }
        }
        el.style.opacity = op.toFixed(3)
        el.style.filter = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : "none"
        el.style.transform = lift < -0.05 ? `translateY(${lift.toFixed(2)}px)` : ""
      }

      if (buttonRef.current && tl && !reduced) {
        const k = Math.exp(-(((t - tl.tap) / 0.07) ** 2))
        buttonRef.current.style.transform = k > 0.01 ? `scale(${(1 - 0.08 * k).toFixed(3)})` : ""
      }

      // ---- Canvas -----------------------------------------------------
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      if (!tl || w === 0) return

      let env = 0
      // Rise over 1 s after the tap, sink to a low shimmer (24%) from `fall`,
      // then fade out when the mic comes back.
      if (t >= tl.tap && t < tl.done)
        env = smooth((t - tl.tap - 0.05) / (take ? 0.6 : 1.0)) * (1 - 0.76 * smooth((t - tl.fall) / (take ? 0.3 : 1.1)))
      else if (t >= tl.done) env = 0.24 * (1 - smooth((t - tl.done) / 0.6))

      const col = e.color
      const still = reduced || !!take?.paused
      const base = h - 6

      if (env > 0.005) {
        if (v === "glyph") {
          const cw = 5.0
          const rh = 7.6
          const cols = Math.floor((w - 8) / cw)
          const x0 = (w - cols * cw) / 2
          const rows = 12
          if (e.chars.length !== cols * rows) e.chars = new Array(cols * rows).fill("")
          ctx.font = `500 7.8px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`
          ctx.textAlign = "center"
          ctx.textBaseline = "middle"
          const c = still ? w * 0.52 : moundCentre(t)
          for (let ci = 0; ci < cols; ci++) {
            const x = x0 + (ci + 0.5) * cw
            const hp = env * 62 * shape(x, t, still)
            const floor = env * Math.exp(-(((x - c) / (w * 0.33)) ** 8))
            for (let r = 0; r < rows; r++) {
              const yc = r * rh + rh / 2
              const d = hp - yc
              // Level is relative to the envelope, so the low shimmer while
              // thinking stays bright instead of fading to dust.
              let lv = d > 0 ? clamp01(d / (30 * Math.max(0.45, env)) + 0.3) : -1
              if (r === 0 && floor > 0.2) lv = Math.max(lv, 0.18 + 0.3 * floor)
              let alpha: number
              if (lv < 0) {
                // A few loose characters float just above the surface.
                if (d < -14 || still || Math.abs(x - c) > w * 0.34) continue
                const idx = ci * rows + r
                const seed = Math.sin(idx * 12.9898 + Math.floor(t * 9) * 78.233) * 43758.5453
                if (seed - Math.floor(seed) > 0.1 * env) continue
                lv = 0.05
                alpha = 0.32 * env
              } else {
                // Flicker: each cell re-rolls its weight about 12 times a second,
                // so the pile reads as loose grains, not a solid shape.
                const n = still ? 0.7 : hn(ci, r, Math.floor(t * 12))
                if (r > 0 && n < 0.1 * (1 - lv)) continue
                lv = clamp01(lv * (0.75 + 0.4 * n))
                alpha = (0.22 + 0.78 * lv) * Math.min(1, env * 3)
              }
              const idx = ci * rows + r
              if (!e.chars[idx] || (!still && Math.random() < 0.32)) e.chars[idx] = pickChar(lv)
              ctx.fillStyle = `rgba(${col},${alpha.toFixed(3)})`
              ctx.fillText(e.chars[idx], x, base - yc + 2)
            }
          }
        } else {
          const pitch = 4.8
          const cols = Math.floor((w - 8) / pitch)
          const x0 = (w - cols * pitch) / 2
          const rows = 18
          const c = still ? w * 0.52 : moundCentre(t)
          for (let ci = 0; ci < cols; ci++) {
            const x = x0 + (ci + 0.5) * pitch
            const hp = env * 62 * shape(x, t, still)
            const floor = env * Math.exp(-(((x - c) / (w * 0.33)) ** 8))
            for (let r = 0; r < rows; r++) {
              const yc = r * pitch + pitch / 2
              const d = hp - yc
              let lv = d > 0 ? clamp01(d / (30 * Math.max(0.45, env)) + 0.12) : -1
              if (r === 0 && floor > 0.2) lv = Math.max(lv, 0.1 + 0.35 * floor * (0.6 + 0.4 * Math.sin(ci * 1.7 + t * 6)))
              let rad: number
              let alpha: number
              if (lv < 0) {
                if (d < -10 || still || Math.abs(x - c) > w * 0.34) continue
                const seed = Math.sin((ci * rows + r) * 12.9898 + Math.floor(t * 9) * 78.233) * 43758.5453
                if (seed - Math.floor(seed) > 0.12 * env) continue
                rad = 0.5
                alpha = 0.35 * env
              } else {
                const n = still ? 0.7 : hn(ci, r, Math.floor(t * 12))
                if (r > 0 && n < 0.34 * (1 - lv)) continue
                const q = clamp01(lv * (0.3 + 0.95 * n))
                rad = 0.45 + 1.75 * q ** 1.25
                alpha = (0.3 + 0.7 * q) * Math.min(1, env * 3)
              }
              ctx.fillStyle = `rgba(${col},${alpha.toFixed(3)})`
              ctx.beginPath()
              ctx.arc(x, base - yc + 2, rad, 0, Math.PI * 2)
              ctx.fill()
            }
          }
        }
      }

      // ---- Particles: peel off the mound and stream to the word ---------
      if (!reduced) {
        while (e.spawned < ws.length && t >= tl.spawns[e.spawned]) {
          const i = e.spawned++
          const el = take ? e.targets[i] : wordRefs.current[i]
          if (!el) continue
          const cr = card.getBoundingClientRect()
          const r = el.getBoundingClientRect()
          const tx = r.left - cr.left
          const ty = r.top - cr.top + r.height / 2 + (take ? h - cr.height : 0)
          // Words scrolled out of the field have nowhere to land.
          if (take && r.top + r.height / 2 < cr.top) continue
          const n = Math.min(30, 14 + Math.round(ws[i].length * 2))
          const c = moundCentre(t)
          for (let k = 0; k < n; k++) {
            const sx = c + (Math.random() - 0.5) * w * 0.13
            const sy = base - env * 62 * shape(sx, t, false) + 4
            const x1 = tx + Math.random() * r.width
            const y1 = ty + (Math.random() - 0.5) * r.height * 0.7
            e.particles.push({
              word: i,
              born: tl.spawns[i] + Math.random() * 0.3,
              dur: 0.42 + Math.random() * 0.22,
              x0: sx,
              y0: sy,
              cx: (sx + x1) / 2 + (Math.random() - 0.3) * 50,
              cy: Math.min(sy, y1) - 6 - Math.random() * 26,
              x1,
              y1,
              size: v === "glyph" ? 1.5 + Math.random() * 1.1 : 0.9 + Math.random() * 0.8,
            })
          }
        }

        const at = (p: Particle, u: number) => {
          const q = u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2
          const a = 1 - q
          return [a * a * p.x0 + 2 * a * q * p.cx + q * q * p.x1, a * a * p.y0 + 2 * a * q * p.cy + q * q * p.y1]
        }
        const keep: Particle[] = []
        for (const p of e.particles) {
          const age = t - p.born
          if (age < 0) {
            keep.push(p)
            continue
          }
          const u = age / p.dur
          if (u > 1.45) continue
          keep.push(p)
          // After landing, linger as a fading speck cloud over the word.
          const fade = u <= 1 ? 1 : 1 - (u - 1) / 0.45
          const [x, y] = at(p, Math.min(1, u))
          const jx = u > 1 ? (Math.random() - 0.5) * 1.6 : 0
          const jy = u > 1 ? (Math.random() - 0.5) * 1.6 : 0
          // Streak: sample the curve a little behind the head.
          if (u > 0.04 && u < 1) {
            const [bx, by] = at(p, Math.max(0, u - 0.07))
            const g = ctx.createLinearGradient(bx, by, x, y)
            g.addColorStop(0, `rgba(${col},0)`)
            g.addColorStop(1, `rgba(${col},${(0.4 * fade).toFixed(3)})`)
            ctx.strokeStyle = g
            ctx.lineWidth = p.size * 0.7
            ctx.beginPath()
            ctx.moveTo(bx, by)
            ctx.lineTo(x, y)
            ctx.stroke()
          }
          ctx.fillStyle = `rgba(${col},${(0.95 * fade).toFixed(3)})`
          if (v === "glyph") ctx.fillRect(x + jx - p.size / 2, y + jy - p.size / 2, p.size, p.size)
          else {
            ctx.beginPath()
            ctx.arc(x + jx, y + jy, p.size, 0, Math.PI * 2)
            ctx.fill()
          }
        }
        e.particles = keep
      }

      // ---- Glow: one blurred copy of the frame on top --------------------
      if ("filter" in ctx) {
        ctx.save()
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.globalCompositeOperation = e.dark ? "lighter" : "source-over"
        ctx.globalAlpha = e.dark ? 0.7 : 0.22
        ctx.filter = `blur(${(3 * dpr).toFixed(1)}px)`
        ctx.drawImage(canvas, 0, 0)
        ctx.restore()
      }
    }
    raf = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      mq.removeEventListener?.("change", onMq)
    }
  }, [begin])

  const live = phase === "listening" || phase === "thinking"
  // Keep the last label while the pill fades out, so "thinking" doesn't flip
  // back to a timer on its way out.
  const statusRef = useRef("0:00")
  if (phase === "thinking") statusRef.current = "thinking"
  else if (phase === "listening") statusRef.current = `0:${String(Math.min(59, seconds)).padStart(2, "0")}`
  const status = statusRef.current
  const label = phase === "listening" ? "Stop dictation" : phase === "thinking" ? "Transcribing" : "Start dictation"

  // Outgoing icon fades first, incoming waits for it: no overlap mid-swap.
  const icon = (on: boolean) =>
    `absolute inset-0 grid place-items-center transition-[opacity,transform] motion-reduce:transition-none ${
      on ? "opacity-100 scale-100 duration-200 delay-[120ms]" : "opacity-0 scale-75 duration-[140ms] delay-0"
    }`

  if (isLive) {
    return (
      <div ref={cardRef} className={className} aria-hidden style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
        <canvas ref={canvasRef} style={{ position: "absolute", left: 0, bottom: 0 }} />
      </div>
    )
  }

  return (
    <div
      className={`relative flex w-full items-center justify-center bg-background px-4 ${className}`}
      style={
        {
          width: "100%",
          height,
          minHeight: 200,
          // Always black, whatever the host theme: the tokens are re-pointed for
          // this subtree only, so every bg-/text- class and the canvas follow.
          "--color-background": "#0b0b0b",
          "--color-foreground": "#f4f4f4",
          "--color-muted-foreground": "#8a8a8a",
          colorScheme: "dark",
        } as CSSProperties
      }
    >
      <div
        ref={cardRef}
        className="relative w-full overflow-hidden"
        style={{
          maxWidth: 440,
          height: 136,
          color: "var(--color-foreground)",
          borderRadius: 22,
          background: "color-mix(in oklab, var(--color-foreground) 7%, var(--color-background))",
          boxShadow:
            "inset 0 1px 0 color-mix(in oklab, var(--color-foreground) 6%, transparent), 0 0 0 1px color-mix(in oklab, var(--color-foreground) 5%, transparent), 0 24px 48px -16px color-mix(in oklab, black 45%, transparent)",
        }}
      >
        <div
          className="absolute select-none"
          style={{ left: 18, top: 15, right: 92, fontSize: 14, lineHeight: "19.5px", maxHeight: 78, overflow: "hidden" }}
          aria-live="polite"
        >
          <span
            ref={idlePhRef}
            aria-hidden={phase !== "idle"}
            className="pointer-events-none absolute left-0 top-0 whitespace-nowrap text-muted-foreground"
            style={{ opacity: 1 }}
          >
            {placeholder}
          </span>
          <span
            ref={listenPhRef}
            aria-hidden
            className="pointer-events-none absolute left-0 top-0 whitespace-nowrap text-muted-foreground"
            style={{ opacity: 0 }}
          >
            {listeningLabel}
          </span>
          <p className="relative m-0" style={{ color: "color-mix(in oklab, var(--color-foreground) 92%, transparent)" }}>
            {words.map((wd, i) => (
              <Fragment key={i}>
                <span
                  ref={(el) => {
                    wordRefs.current[i] = el
                  }}
                  className="inline-block"
                  style={{ opacity: 0 }}
                >
                  {wd}
                </span>
                {i < words.length - 1 ? " " : null}
              </Fragment>
            ))}
          </p>
        </div>

        <canvas ref={canvasRef} aria-hidden className="pointer-events-none absolute left-0 top-0" />

        <div
          className={`absolute flex items-center gap-[5px] text-muted-foreground transition-opacity duration-300 motion-reduce:transition-none ${
            live ? "opacity-100" : "opacity-0"
          }`}
          style={{ right: 19, top: 15, height: 19.5, fontSize: 11, fontVariantNumeric: "tabular-nums" }}
          aria-hidden={!live}
        >
          <span
            className={`block rounded-full ${status === "thinking" ? "gmv-pulse motion-reduce:animate-none" : ""}`}
            style={{ background: "var(--color-foreground)", width: 5, height: 5 }}
          />
          <span>{status}</span>
        </div>

        <button
          ref={buttonRef}
          type="button"
          onClick={onPress}
          aria-label={label}
          className="absolute grid place-items-center rounded-full outline-none transition-[background-color] duration-200 focus-visible:ring-2 focus-visible:ring-foreground/40 active:scale-95 motion-reduce:transition-none"
          style={{
            right: 14,
            bottom: 21,
            width: 41,
            height: 41,
            background: "color-mix(in oklab, var(--color-foreground) 14%, var(--color-background))",
            color: "var(--color-foreground)",
          }}
        >
          <span className={icon(!live)}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <rect x="9" y="2.5" width="6" height="12" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0" />
              <path d="M12 18v3.5" />
            </svg>
          </span>
          <span className={icon(phase === "listening")}>
            <span className="block" style={{ background: "var(--color-foreground)", width: 11, height: 11, borderRadius: 2.5 }} />
          </span>
          <span className={icon(phase === "thinking")}>
            <span className="flex gap-[3px]">
              {[0, 1, 2].map((d) => (
                <span key={d} className="block rounded-full" style={{ background: "var(--color-foreground)", width: 3.5, height: 3.5 }} />
              ))}
            </span>
          </span>
        </button>

        <style>{`
          @keyframes gmv-pulse { 0%, 100% { opacity: 1 } 50% { opacity: 0.3 } }
          .gmv-pulse { animation: gmv-pulse 1.1s ease-in-out infinite; }
          @media (prefers-reduced-motion: reduce) { .gmv-pulse { animation: none; } }
        `}</style>
      </div>
    </div>
  )
}
