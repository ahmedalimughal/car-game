import { useEffect, useRef, useState, type ReactNode } from 'react';
import { uiSound } from './uiSound';

/* ─────────── keyboard layers: Esc / Enter go to the top-most open layer only ─────────── */

type Layer = { onEsc?: () => void; onKey?: (e: KeyboardEvent) => boolean | void; modal?: boolean; capture?: boolean };
const layers: Layer[] = [];
let installed = false;

function install() {
  if (installed) return;
  installed = true;
  window.addEventListener(
    'keydown',
    (e) => {
      if (!layers.length) return;
      if (e.target instanceof HTMLInputElement && e.key !== 'Escape' && e.key !== 'Enter') return;
      // top-most layer first; a key handled (true) or a modal layer stops the walk
      for (let i = layers.length - 1; i >= 0; i--) {
        const l = layers[i];
        if (l.onKey && l.onKey(e) === true) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (e.key === 'Escape' && l.onEsc) {
          e.preventDefault();
          e.stopPropagation();
          l.onEsc();
          return;
        }
        if (l.modal) break;
      }
      // full-screen menus own the keyboard: nothing reaches the game underneath
      if (layers.some((l) => l.capture)) e.stopPropagation();
    },
    true,
  );
}

/** Register a keyboard layer while `active`. Handlers always see the latest closure. */
export function useLayer(layer: Layer, active = true) {
  const ref = useRef(layer);
  ref.current = layer;
  useEffect(() => {
    if (!active) return;
    install();
    const l: Layer = { onEsc: ref.current.onEsc ? () => ref.current.onEsc?.() : undefined, onKey: (e) => ref.current.onKey?.(e), modal: ref.current.modal, capture: ref.current.capture };
    layers.push(l);
    return () => {
      const i = layers.indexOf(l);
      if (i >= 0) layers.splice(i, 1);
    };
  }, [active]);
}

/* ─────────── primitives ─────────── */

export function Keycap({ k, ghost }: { k: string; ghost?: boolean }) {
  return <kbd className={`keycap ${ghost ? 'ghost' : ''}`}>{k}</kbd>;
}

export function Btn({ children, onClick, kind, sm, disabled, title, autoFocus }: { children: ReactNode; onClick(): void; kind?: 'primary' | 'danger'; sm?: boolean; disabled?: boolean; title?: string; autoFocus?: boolean }) {
  return (
    <button
      className={`btn ${kind ?? ''} ${sm ? 'sm' : ''}`}
      disabled={disabled}
      title={title}
      autoFocus={autoFocus}
      onMouseEnter={() => !disabled && uiSound.hover()}
      onClick={() => {
        uiSound.select();
        onClick();
      }}
    >
      {children}
    </button>
  );
}

export interface MenuItem {
  id: string;
  label: string;
  hint?: ReactNode;
  disabled?: boolean;
  onSelect(): void;
}

/** Vertical menu with arrow-key / Enter navigation and hover focus. */
export function MenuList({ items, active = true, initial = 0 }: { items: MenuItem[]; active?: boolean; initial?: number }) {
  const [focus, setFocus] = useState(() => {
    const i = items.findIndex((x, j) => j >= initial && !x.disabled);
    return i < 0 ? 0 : i;
  });
  const move = (d: number) => {
    let i = focus;
    for (let n = 0; n < items.length; n++) {
      i = (i + d + items.length) % items.length;
      if (!items[i].disabled) break;
    }
    if (i !== focus) uiSound.hover();
    setFocus(i);
  };
  useLayer(
    {
      onKey: (e) => {
        if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') return move(1), true;
        if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') return move(-1), true;
        if (e.key === 'Enter' || e.key === ' ') {
          const it = items[focus];
          if (it && !it.disabled) {
            uiSound.select();
            it.onSelect();
          }
          return true;
        }
      },
    },
    active,
  );
  return (
    <div className="mlist" role="menu">
      {items.map((it, i) => (
        <button
          key={it.id}
          role="menuitem"
          className={`mitem ${i === focus ? 'focus' : ''}`}
          disabled={it.disabled}
          onMouseEnter={() => {
            if (it.disabled) return;
            if (i !== focus) uiSound.hover();
            setFocus(i);
          }}
          onClick={() => {
            uiSound.select();
            it.onSelect();
          }}
        >
          <span>{it.label}</span>
          {it.hint && <small>{it.hint}</small>}
        </button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange, keys = true }: { tabs: { id: T; label: string }[]; value: T; onChange(t: T): void; keys?: boolean }) {
  const idx = tabs.findIndex((t) => t.id === value);
  const go = (d: number) => {
    uiSound.tab();
    onChange(tabs[(idx + d + tabs.length) % tabs.length].id);
  };
  return (
    <div className="tabs" role="tablist">
      {keys && (
        <button className="tabs-key" onClick={() => go(-1)} aria-label="Previous tab">
          <Keycap k="Q" />
        </button>
      )}
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={t.id === value}
          className={`tab ${t.id === value ? 'sel' : ''}`}
          onMouseEnter={() => uiSound.hover()}
          onClick={() => {
            if (t.id !== value) uiSound.tab();
            onChange(t.id);
          }}
        >
          {t.label}
        </button>
      ))}
      {keys && (
        <button className="tabs-key" onClick={() => go(1)} aria-label="Next tab">
          <Keycap k="E" />
        </button>
      )}
    </div>
  );
}

export function Segmented<T extends string | number | boolean>({ options, value, onChange }: { options: { v: T; label: string; disabled?: boolean }[]; value: T; onChange(v: T): void }) {
  return (
    <div className="seg" role="radiogroup">
      {options.map((o) => (
        <button
          key={String(o.v)}
          role="radio"
          aria-checked={o.v === value}
          disabled={o.disabled}
          className={o.v === value ? 'sel' : ''}
          onClick={() => {
            if (o.v !== value) uiSound.toggle(true);
            onChange(o.v);
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Slider({ value, min, max, step, onChange, format }: { value: number; min: number; max: number; step: number; onChange(v: number): void; format?: (v: number) => string }) {
  const p = ((value - min) / (max - min)) * 100;
  return (
    <div className="slider">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ ['--p' as string]: `${p}%` }}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        onPointerUp={() => uiSound.tab()}
      />
      <span className="val">{format ? format(value) : value}</span>
    </div>
  );
}

export function Toggle({ value, onChange, labels = ['Off', 'On'] }: { value: boolean; onChange(v: boolean): void; labels?: [string, string] }) {
  return (
    <button
      className={`toggle ${value ? 'on' : ''}`}
      role="switch"
      aria-checked={value}
      onClick={() => {
        uiSound.toggle(!value);
        onChange(!value);
      }}
    >
      <span className="state">{value ? labels[1] : labels[0]}</span>
      <span className="track" />
    </button>
  );
}

export function Row({ label, note, children, onFocusHelp }: { label: string; note?: string; children: ReactNode; onFocusHelp?(): void }) {
  return (
    <div className="row" onMouseEnter={onFocusHelp} onFocus={onFocusHelp}>
      <div className="lbl">
        {label}
        {note && <small>{note}</small>}
      </div>
      <div className="ctl">{children}</div>
    </div>
  );
}

export function ProgressBar({ value }: { value: number }) {
  return (
    <div className="progress" role="progressbar" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ transform: `scaleX(${Math.max(0, Math.min(1, value))})` }} />
    </div>
  );
}

/** Confirmation modal (replaces window.confirm). Enter confirms, Esc cancels. */
export function Confirm({ title, text, confirm, danger, onConfirm, onCancel }: { title: string; text: string; confirm: string; danger?: boolean; onConfirm(): void; onCancel(): void }) {
  useLayer({
    modal: true,
    onEsc: () => {
      uiSound.back();
      onCancel();
    },
    onKey: (e) => {
      if (e.key === 'Enter') {
        uiSound.confirm();
        onConfirm();
        return true;
      }
    },
  });
  return (
    <div className="modal-wrap" onClick={onCancel}>
      <div className="modal" role="alertdialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        <p>{text}</p>
        <div className="actions">
          <Btn onClick={onCancel}>
            <Keycap k="Esc" ghost /> Cancel
          </Btn>
          <Btn kind={danger ? 'danger' : 'primary'} onClick={onConfirm} autoFocus>
            <Keycap k="Enter" ghost /> {confirm}
          </Btn>
        </div>
      </div>
    </div>
  );
}

/** Footer legend of keyboard shortcuts. */
export function Legend({ items }: { items: [string, string][] }) {
  return (
    <div className="legend">
      {items.map(([k, t]) => (
        <span key={k + t}>
          <Keycap k={k} /> {t}
        </span>
      ))}
    </div>
  );
}
