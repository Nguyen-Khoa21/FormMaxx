import type { ReactNode } from "react";

export function Card({ title, right, children, className = "" }: { title?: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-zinc-800 bg-zinc-900/60 ${className}`}>
      {title && (
        <header className="flex items-center justify-between border-b border-zinc-800 px-4 py-2.5">
          <h2 className="text-[11px] font-semibold tracking-[0.14em] text-zinc-400 uppercase">{title}</h2>
          {right}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  size = "md",
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: ReactNode; disabled?: boolean }>;
  onChange: (v: T) => void;
  size?: "sm" | "md";
}) {
  return (
    <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-900 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={`rounded-md font-medium transition-colors disabled:opacity-40 ${size === "sm" ? "px-2.5 py-1 text-xs" : "px-4 py-1.5 text-sm"} ${
            value === o.value ? "bg-lime-300 text-zinc-950" : "text-zinc-400 hover:text-zinc-100"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Button({
  children,
  onClick,
  variant = "default",
  disabled,
  title,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "default" | "primary" | "ghost";
  disabled?: boolean;
  title?: string;
}) {
  const styles = {
    default: "border border-zinc-700 bg-zinc-800 text-zinc-100 hover:bg-zinc-700",
    primary: "bg-lime-300 text-zinc-950 hover:bg-lime-200",
    ghost: "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800",
  }[variant];
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${styles}`}
    >
      {children}
    </button>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-400 select-none">
      <span className={`relative h-4 w-7 rounded-full transition-colors ${checked ? "bg-lime-300" : "bg-zinc-700"}`}>
        <span
          className={`absolute top-0.5 h-3 w-3 rounded-full bg-zinc-950 transition-transform ${checked ? "translate-x-3.5" : "translate-x-0.5"}`}
        />
      </span>
      <input type="checkbox" className="sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}
