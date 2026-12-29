import { useState, useId, useRef, useEffect, type ReactNode, type CSSProperties } from "react";
import { Popover } from "radix-ui";
import { ChevronDown, Check, X } from "lucide-react";

type Key = string | number;
type Props<T extends Key, M extends boolean = false> = {
  id?: string;
  placeholder?: string;
  options?: readonly { value: T; label: ReactNode; disabled?: boolean }[];
  value?: M extends true ? T[] : T | null;
  onChange?: (value: M extends true ? T[] : T) => void;
  multiple?: M;
  showSearch?: boolean;
  allowClear?: boolean;
  loading?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  className?: string;
  style?: CSSProperties;
  notFoundContent?: ReactNode;
  renderPanel?: (menu: ReactNode) => ReactNode;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
};
export function Combobox<T extends Key, M extends boolean = false>({
  value,
  onChange,
  options = [],
  multiple,
  disabled,
  placeholder,
  showSearch,
  loading,
  allowClear,
  autoFocus,
  style,
  className = "",
  notFoundContent,
  renderPanel,
  ...attrs
}: Props<T, M>) {
  const id = useId(),
    input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false),
    [query, search] = useState(""),
    [index, move] = useState(0);
  const selected: Key[] = Array.isArray(value) ? value : value == null ? [] : [value];
  const labels = selected.map((v) => options.find((o) => o.value === v)?.label ?? v).join("、");
  const visible = options.filter((o) => !query || String(o.label).toLowerCase().includes(query.toLowerCase()));
  const active = visible[index];
  const change = (v: T | Key[] | undefined) => onChange?.(v as M extends true ? T[] : T);
  function expand(v: boolean) {
    setOpen(v);
    search("");
    move(
      Math.max(
        0,
        options.findIndex((o) => selected.includes(o.value)),
      ),
    );
  }
  function choose(key: T) {
    change(multiple ? (selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key]) : key);
    if (!multiple) expand(false);
    input.current?.focus();
  }
  useEffect(() => {
    if (open) document.getElementById(id + "-" + index)?.scrollIntoView({ block: "nearest" });
  }, [index, open, query, id]);
  useEffect(() => {
    if (renderPanel && open) {
      expand(false);
      input.current?.focus();
    }
  }, [value]);
  const menu = (
    <div role="listbox" id={id} aria-multiselectable={!!multiple} className="work-options">
      {!visible.length && (
        <div className="px-3 py-2 text-mute">{loading ? "加载中…" : (notFoundContent ?? "暂无匹配项")}</div>
      )}
      {visible.map((o, i) => (
        <div
          key={o.value}
          role="option"
          aria-selected={selected.includes(o.value)}
          aria-disabled={o.disabled}
          id={id + "-" + i}
          data-active={index === i}
          onMouseMove={() => move(i)}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (!o.disabled) choose(o.value);
          }}
        >
          <span>{o.label}</span>
          {selected.includes(o.value) && <Check size={14} />}
        </div>
      ))}
    </div>
  );
  return (
    <Popover.Root open={open} onOpenChange={expand}>
      <Popover.Anchor asChild>
        <div className={"work-select " + className} style={style} data-disabled={disabled}>
          <input
            {...attrs}
            ref={input}
            role="combobox"
            aria-expanded={open}
            aria-autocomplete={showSearch ? "list" : "none"}
            aria-controls={id}
            aria-activedescendant={open && active ? id + "-" + index : undefined}
            data-initial={autoFocus ? "" : undefined}
            disabled={disabled}
            readOnly={!showSearch}
            placeholder={labels || placeholder}
            title={labels}
            value={open && showSearch ? query : labels}
            onChange={(e) => {
              setOpen(true);
              search(e.target.value);
              move(0);
            }}
            onClick={() => expand(!open || !!showSearch)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Tab") {
                if (open && renderPanel && !e.shiftKey) {
                  const add = document.getElementById(id)?.parentElement?.querySelector("input");
                  if (add) {
                    e.preventDefault();
                    add.focus();
                    return;
                  }
                }
                expand(false);
                return;
              }
              if (e.key === "Escape" && open) {
                e.preventDefault();
                e.stopPropagation();
                expand(false);
                return;
              }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                if (!open) expand(true);
                else if (visible.length)
                  move((index + (e.key === "ArrowDown" ? 1 : -1) + visible.length) % visible.length);
              } else if (e.key === "Enter" || (!showSearch && e.key === " ")) {
                e.preventDefault();
                if (!open) expand(true);
                else if (active && !active.disabled) choose(active.value);
              } else if (!query && allowClear && (e.key === "Backspace" || e.key === "Delete")) {
                change(multiple ? [] : undefined);
              }
            }}
          />
          {allowClear && !disabled && selected.length > 0 ? (
            <button
              type="button"
              aria-label="清除选择"
              className="work-x"
              onClick={() => {
                change(multiple ? [] : undefined);
                expand(false);
                input.current?.focus();
              }}
            >
              <X />
            </button>
          ) : (
            <ChevronDown size={14} />
          )}
        </div>
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          className="work-list"
          sideOffset={4}
          collisionPadding={8}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => {
            e.preventDefault();
            expand(false);
            input.current?.focus();
          }}
          onInteractOutside={(e) => {
            if (input.current?.parentElement?.contains(e.target as Node)) e.preventDefault();
          }}
        >
          {renderPanel ? renderPanel(menu) : menu}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
