import {
  createContext,
  useContext,
  cloneElement,
  useRef,
  useMemo,
  type ReactElement,
  type ReactNode,
} from "react";
import { Controller, useForm, useWatch, type UseFormReturn, type FieldValues } from "react-hook-form";

export function useWorkspaceForm<T extends FieldValues>() {
  const methods = useForm<FieldValues>();
  const defaults = useRef<FieldValues>({});
  return useMemo(() => {
    const setFieldValue = (key: string, value: unknown) => methods.setValue(key, value);
    return {
      methods,
      defaults,
      setFieldValue,
      getFieldValue: <K extends keyof T & string>(key: K) => methods.getValues(key) as T[K],
      setFieldsValue: (values: Partial<T>) => {
        methods.clearErrors();
        for (const [key, v] of Object.entries(values)) setFieldValue(key, v);
      },
      resetFields: () => methods.reset({ ...defaults.current }),
      validateFields: async (): Promise<T> => {
        if (!(await methods.trigger())) {
          requestAnimationFrame(() =>
            document.querySelector<HTMLElement>(".work-window .has-error :is(input,textarea,button)")?.focus(),
          );
          throw Error("请检查表单");
        }
        return methods.getValues() as T;
      },
    };
  }, [methods]);
}
export type FormInstance<T extends FieldValues> = ReturnType<typeof useWorkspaceForm<T>>;
export function useFieldValue<T extends FieldValues, K extends keyof T & string>(key: K, form: FormInstance<T>) {
  return useWatch({ control: form.methods.control, name: key }) as T[K];
}
type Scope = {
  methods: UseFormReturn;
  defaults: { current: FieldValues };
  changed?: (values: FieldValues) => void;
};
const Context = createContext<Scope | null>(null);
export function WorkspaceForm<T extends FieldValues>({
  form,
  children,
  initialValues,
  onValuesChange,
}: {
  form: FormInstance<T>;
  children: ReactNode;
  initialValues?: T;
  onValuesChange?: (values: Partial<T>) => void;
}) {
  Object.assign(form.defaults.current, initialValues);
  return (
    <Context.Provider
      value={{ methods: form.methods, defaults: form.defaults, changed: (v) => onValuesChange?.(v as Partial<T>) }}
    >
      <form className="work-form" noValidate onSubmit={(e) => e.preventDefault()}>
        {children}
      </form>
    </Context.Provider>
  );
}
export function FormField({
  name,
  label,
  children,
  rules,
  initialValue,
  extra,
  className = "",
  hidden,
  valuePropName = "value",
  tooltip,
}: {
  name?: string;
  label?: ReactNode;
  children: ReactElement;
  rules?: { required?: boolean; message?: string; whitespace?: boolean }[];
  initialValue?: unknown;
  extra?: ReactNode;
  className?: string;
  hidden?: boolean;
  valuePropName?: string;
  tooltip?: string;
}) {
  const { methods, defaults, changed } = useContext(Context)!;
  if (!name)
    return (
      <div className="work-field">
        <div>{label}</div>
        {children}
      </div>
    );
  if (initialValue !== undefined && !(name in defaults.current)) defaults.current[name] = initialValue;
  const rule = rules?.[0];
  return (
    <Controller
      name={name}
      control={methods.control}
      defaultValue={defaults.current[name]}
      rules={{
        validate: (v) => {
          if (rule?.required && (v == null || v === "" || (rule.whitespace && typeof v === "string" && !v.trim())))
            return rule.message || "请填写此项";
          const { min, max } = children.props;
          if (typeof v === "number" && (v < min || v > max)) return "请输入有效范围内的数值";
          return true;
        },
      }}
      render={({ field, fieldState: { error } }) => (
        <div hidden={hidden} className={`work-field ${className} ${error ? "has-error" : ""}`}>
          {label && (
            <label htmlFor={name} title={tooltip}>
              {label}
              {rule?.required && <span aria-hidden="true"> *</span>}
            </label>
          )}
          {cloneElement(children, {
            id: name,
            "aria-invalid": !!error,
            "aria-describedby": error ? name + "-error" : undefined,
            [valuePropName]: field.value,
            onChange: (v: unknown) => {
              const value = v && typeof v === "object" && "target" in v ? (v.target as HTMLInputElement).value : v;
              field.onChange(value);
              children.props.onChange?.(v);
              changed?.({ [name]: value });
            },
          })}
          {error ? (
            <small id={name + "-error"} role="alert" className="field-error">
              {error.message}
            </small>
          ) : (
            extra && <small>{extra}</small>
          )}
        </div>
      )}
    />
  );
}
