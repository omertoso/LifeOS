import {
  forwardRef,
  useId,
  useRef,
  useState,
  type ReactNode,
  type ReactElement,
  type ComponentProps,
  type KeyboardEvent,
} from "react";
import { Switch as Toggle, Slot } from "radix-ui";
import { Eye, EyeOff, X } from "lucide-react";
import dayjs, { type Dayjs } from "dayjs";
import { Input as Base } from "./input";
type TextProps = Omit<ComponentProps<"input">, "size" | "prefix"> & {
  prefix?: ReactNode;
  "data-initial"?: string;
  size?: string;
  allowClear?: boolean;
  variant?: string;
  onPressEnter?: (e: KeyboardEvent<HTMLInputElement>) => void;
};
export const TextInput = forwardRef<HTMLInputElement, TextProps>(function TextInput(
  { onPressEnter, onKeyDown, allowClear, variant, prefix, size, style, autoFocus, ...props },
  ref,
) {
  const input = (
    <Base
      {...props}
      {...("value" in props ? { value: props.value ?? "" } : {})}
      autoFocus={autoFocus}
      data-initial={autoFocus ? "" : props["data-initial"]}
      ref={ref}
      data-variant={variant}
      data-size={size}
      style={prefix || allowClear ? undefined : style}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (!e.defaultPrevented && e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229)
          onPressEnter?.(e);
      }}
    />
  );
  return prefix || allowClear ? (
    <span className="input-affix" style={style}>
      {prefix}
      {input}
      {allowClear && props.value && (
        <button
          className="work-x"
          type="button"
          aria-label="清空"
          onClick={(e) => {
            const field = e.currentTarget.parentElement!.querySelector("input")!;
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "");
            field.dispatchEvent(new Event("input", { bubbles: true }));
            field.focus();
          }}
        >
          <X />
        </button>
      )}
    </span>
  ) : (
    input
  );
});
export const Textarea = forwardRef<HTMLTextAreaElement, ComponentProps<"textarea">>(function Textarea(
  { value, autoFocus, className, ...props },
  ref,
) {
  return (
    <textarea
      {...props}
      data-initial={autoFocus ? "" : undefined}
      value={value ?? ""}
      ref={ref}
      className={"work-input " + (className ?? "")}
    />
  );
});
export function PasswordInput(props: TextProps) {
  const [show, set] = useState(false);
  return (
    <div className="input-affix">
      <TextInput type={show ? "text" : "password"} {...props} />
      <button type="button" aria-label={show ? "隐藏" : "显示"} className="work-x" onClick={() => set(!show)}>
        {show ? <EyeOff /> : <Eye />}
      </button>
    </div>
  );
}
export function NumberInput({
  value,
  onChange,
  ...props
}: Omit<TextProps, "value" | "onChange"> & { value?: number | null; onChange?: (v: number | null) => void }) {
  return (
    <TextInput
      type="number"
      inputMode="decimal"
      step="any"
      {...props}
      value={value ?? ""}
      onChange={(e) => onChange?.(e.target.value === "" ? null : e.target.valueAsNumber)}
    />
  );
}
export function DateField({
  value,
  onChange,
  disabledDate,
  allowClear = true,
  ...props
}: Omit<TextProps, "value" | "onChange"> & {
  value?: Dayjs;
  onChange?: (v: Dayjs | null) => void;
  disabledDate?: (v: Dayjs) => boolean;
}) {
  return (
    <TextInput
      {...props}
      type="date"
      required={!allowClear}
      value={value?.format("YYYY-MM-DD") ?? ""}
      onChange={(e) => {
        const date = e.currentTarget.value;
        if (!date) {
          if (allowClear) onChange?.(null);
        } else if (!disabledDate?.(dayjs(date))) onChange?.(dayjs(date));
      }}
    />
  );
}
export function AutoComplete({ options, ...props }: TextProps & { options?: { value: string }[] }) {
  const id = useId();
  return (
    <>
      <TextInput {...props} list={id} />
      <datalist id={id}>{options?.map((o) => <option key={o.value} value={o.value} />)}</datalist>
    </>
  );
}
export function Checkbox({ children, ...props }: ComponentProps<"input">) {
  return (
    <label className="work-check">
      <input type="checkbox" {...props} />
      {children}
    </label>
  );
}
export function Switch({
  onChange,
  checked,
  checkedChildren,
  unCheckedChildren,
  ...props
}: {
  checked?: boolean;
  onChange?: (b: boolean) => void;
  checkedChildren?: ReactNode;
  unCheckedChildren?: ReactNode;
}) {
  return (
    <Toggle.Root {...props} className="work-switch" checked={!!checked} onCheckedChange={onChange}>
      <Toggle.Thumb />
      {checked ? checkedChildren : unCheckedChildren}
    </Toggle.Root>
  );
}
export function FilePicker({
  children,
  beforeUpload,
  accept,
}: {
  children: ReactElement;
  accept: string;
  beforeUpload: (file: File) => unknown;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Slot.Root onClick={() => input.current?.click()}>{children}</Slot.Root>
      <input
        hidden
        ref={input}
        type="file"
        accept={accept}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) beforeUpload(file);
          e.target.value = "";
        }}
      />
    </>
  );
}
