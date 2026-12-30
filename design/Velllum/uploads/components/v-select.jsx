(() => {
  const { useEffect, useRef, useState } = React;

  const CheckIcon = props => <window.VellumUI.AppIcon name="Check" {...props}/>;
  const ChevronIcon = props => <window.VellumUI.AppIcon name="ChevronDown" {...props}/>;
  const normalizeOptions = options => options.map(option => typeof option === "object"
    ? { value: option.value, label: option.label ?? option.value, icon: option.icon, sub: option.sub, disabled: !!option.disabled }
    : { value: option, label: option, sub: "", disabled: false });

  const VSelect = ({
    value,
    onValueChange,
    options,
    placeholder = "Select",
    disabled = false,
    className = "",
    ariaLabel = "Select",
    menuWidth,
    sharedLayout = false,
    floating = false,
    displayValue,
    alignEnd = false,
  }) => {
    const items = normalizeOptions(options);
    const rootRef = useRef(null);
    const triggerRef = useRef(null);
    const contentRef = useRef(null);
    const optionRefs = useRef([]);
    const focusOnOpen = useRef(false);
    const typeahead = useRef({text:"", at:0});
    const [open, setOpen] = useState(false);
    const [placement, setPlacement] = useState("bottom");
    const selectedIndex = Math.max(0, items.findIndex(item => item.value === value));
    const [activeIndex, setActiveIndex] = useState(selectedIndex);
    const selected = items.find(item => item.value === value);
    const enabled = items.map((item, index) => item.disabled ? -1 : index).filter(index => index >= 0);
    const controlId = ariaLabel.replace(/\s+/g, "-").toLowerCase();
    const SharedList = sharedLayout && window.VellumUI.SharedRowBackground;
    const List = SharedList || 'div';

    const move = (from, delta) => {
      if (!enabled.length) return -1;
      const current = enabled.indexOf(from);
      if (current < 0) return delta > 0 ? enabled[0] : enabled[enabled.length - 1];
      return enabled[(current + delta + enabled.length) % enabled.length];
    };
    const openMenu = (direction = 0) => {
      if (disabled) return;
      const start = items[selectedIndex]?.disabled
        ? (direction < 0 ? enabled[enabled.length - 1] : enabled[0])
        : selectedIndex;
      typeahead.current = {text:"", at:0};
      setActiveIndex(start);
      focusOnOpen.current = floating || direction !== 0;
      setOpen(true);
    };
    const closeMenu = (restoreFocus = false) => {
      setOpen(false);
      if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus());
    };
    const choose = index => {
      const item = items[index];
      if (!item || item.disabled) return;
      onValueChange(item.value);
      closeMenu(true);
    };

    useEffect(() => {
      if (!open) return;
      const onPointer = event => {
        if (!rootRef.current?.contains(event.target)) closeMenu();
      };
      const onEscape = event => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          if (floating) event.preventDefault();
          closeMenu(true);
        }
      };
      window.addEventListener("pointerdown", onPointer);
      window.addEventListener("keydown", onEscape);
      return () => {
        window.removeEventListener("pointerdown", onPointer);
        window.removeEventListener("keydown", onEscape);
      };
    }, [open]);

    React.useLayoutEffect(() => {
      if (floating || !open || !triggerRef.current || !contentRef.current) return;
      const rect = triggerRef.current.getBoundingClientRect();
      const height = contentRef.current.scrollHeight;
      const below = window.innerHeight - rect.bottom;
      setPlacement(below < height + 16 && rect.top > below ? "top" : "bottom");
    }, [open, items.length, floating]);

    React.useLayoutEffect(() => {
      const panel = contentRef.current, trigger = triggerRef.current;
      if (!floating || !open || !panel || !trigger) return;
      const update = event => {
        if (event?.type === "scroll" && panel.contains(event.target)) return;
        const rect = trigger.getBoundingClientRect();
        const dialog = trigger.closest("dialog")?.getBoundingClientRect();
        if (dialog && (rect.bottom <= dialog.top || rect.top >= dialog.bottom)) {
          closeMenu();
          return;
        }
        const below = window.innerHeight - rect.bottom - 14;
        const above = rect.top - 14;
        const up = below < 280 && above > below;
        const height = Math.min(280, up ? above : below);
        const width = Math.min(menuWidth || rect.width, window.innerWidth - 16);
        panel.style.setProperty("--select-available-height", height + "px");
        panel.style.width = width + "px";
        panel.style.left = Math.max(8, Math.min(alignEnd ? rect.right - width : rect.left, window.innerWidth - width - 8)) + "px";
        panel.style.top = (up ? rect.top - 6 - panel.offsetHeight : rect.bottom + 6) + "px";
      };
      panel.showPopover();
      update();
      window.addEventListener("resize", update);
      window.addEventListener("scroll", update, true);
      return () => {
        window.removeEventListener("resize", update);
        window.removeEventListener("scroll", update, true);
        if (panel.matches(":popover-open")) panel.hidePopover();
      };
    }, [open, floating, menuWidth]);

    useEffect(() => {
      if (!open || !focusOnOpen.current) return;
      focusOnOpen.current = false;
      requestAnimationFrame(() => optionRefs.current[activeIndex]?.focus());
    }, [open, activeIndex]);

    const onTriggerKeyDown = event => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        openMenu(event.key === "ArrowDown" ? 1 : -1);
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        open ? closeMenu() : openMenu();
      } else if (event.key === "Escape") {
        event.preventDefault();
        closeMenu();
      }
    };
    const onOptionKeyDown = (event, index) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const next = move(index, event.key === "ArrowDown" ? 1 : -1);
        setActiveIndex(next);
        optionRefs.current[next]?.focus();
      } else if (event.key === "Home" || event.key === "End") {
        event.preventDefault();
        const next = event.key === "Home" ? enabled[0] : enabled[enabled.length - 1];
        setActiveIndex(next);
        optionRefs.current[next]?.focus();
      } else if (event.key === "Escape") {
        event.preventDefault();
        closeMenu(true);
      } else if (event.key === "Tab") {
        closeMenu();
      } else if (floating && event.key.length === 1 && event.key !== " " && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        const now = Date.now();
        const query = (now - typeahead.current.at < 700 ? typeahead.current.text : "") + event.key.toLowerCase();
        typeahead.current = {text:query, at:now};
        const next = items.findIndex(item => !item.disabled && String(item.label).toLowerCase().includes(query));
        if (next >= 0) {
          setActiveIndex(next);
          optionRefs.current[next]?.focus();
        }
      }
    };

    return (
      <div ref={rootRef} className={`v-select ${placement} ${open ? "open" : ""} ${SharedList ? 'shared-layout' : ''} ${className}`.trim()}>
        <button
          ref={triggerRef}
          type="button"
          role="combobox"
          aria-label={window.VellumI18n?.t ? window.VellumI18n.t(ariaLabel) : ariaLabel}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={`${controlId}-list`}
          aria-activedescendant={open ? `${controlId}-option-${activeIndex}` : undefined}
          disabled={disabled}
          className="v-select-trigger"
          onClick={() => open ? closeMenu() : openMenu()}
          onKeyDown={onTriggerKeyDown}
        >
          {selected?.icon && (typeof selected.icon !== "string" ? selected.icon : (selected.icon.includes('google-deepmind') || selected.icon.includes('ollama-color')) ? <span className="model-vendor-icon model-monochrome-mark" style={{maskImage:`url(${selected.icon})`,WebkitMaskImage:`url(${selected.icon})`}} aria-hidden="true"/> : <img className="model-vendor-icon" src={selected.icon} alt=""/>)}
          <span className={`v-select-value ${selected ? "" : "placeholder"}`}>{window.VellumI18n?.t ? window.VellumI18n.t(displayValue ?? selected?.label ?? placeholder) : (displayValue ?? selected?.label ?? placeholder)}</span>
          <span className="v-select-chevron"><ChevronIcon size={14} /></span>
        </button>
        <div
          ref={contentRef}
          id={`${controlId}-list`}
          role="listbox"
          aria-label={window.VellumI18n?.t ? window.VellumI18n.t(ariaLabel) : ariaLabel}
          aria-hidden={!open}
          popover={floating ? "manual" : undefined}
          className="v-select-content"
          style={menuWidth ? { width: menuWidth } : undefined}
        >
          <List className="v-select-list" {...(SharedList ? {activeSelector:'.v-select-option.active:not(:disabled)',refreshKey:open+':'+activeIndex} : {})}>
            {items.map((item, index) => (
              <button
                key={item.value}
                ref={node => optionRefs.current[index] = node}
                id={`${controlId}-option-${index}`}
                type="button"
                role="option"
                data-shared-row={SharedList ? '' : undefined}
                aria-selected={item.value === value}
                disabled={item.disabled}
                tabIndex={open && index === activeIndex ? 0 : -1}
                className={`v-select-option ${item.value === value ? "selected" : ""} ${index === activeIndex ? "active" : ""}`}
                style={{ transitionDelay: open ? `${Math.min(index, 5) * 35}ms` : "0ms" }}
                onMouseEnter={() => !item.disabled && setActiveIndex(index)}
                onClick={() => choose(index)}
                onKeyDown={event => onOptionKeyDown(event, index)}
              >
                {item.icon && (typeof item.icon !== "string" ? item.icon : (item.icon.includes('google-deepmind') || item.icon.includes('ollama-color')) ? <span className="model-vendor-icon model-monochrome-mark" style={{maskImage:`url(${item.icon})`,WebkitMaskImage:`url(${item.icon})`}} aria-hidden="true"/> : <img className="model-vendor-icon" src={item.icon} alt=""/>)}
                <span className="v-select-option-copy">
                  <span>{window.VellumI18n?.t ? window.VellumI18n.t(item.label) : item.label}</span>
                  {item.sub && <span className="v-select-option-sub">{window.VellumI18n?.t ? window.VellumI18n.t(item.sub) : item.sub}</span>}
                </span>
                <span className="v-select-check"><CheckIcon size={14} /></span>
              </button>
            ))}
          </List>
        </div>
      </div>
    );
  };

  window.VellumUI = Object.assign(window.VellumUI || {}, { VSelect });
})();
