import {
  useRef,
  useState,
  useEffect,
  createContext,
  useContext,
  type ReactNode,
  type ReactElement,
  type CSSProperties,
} from "react";
import { DropdownMenu as Menu, Popover as Pop, Tooltip as Tip, Slot } from "radix-ui";
import { X, ChevronRight, LoaderCircle } from "lucide-react";
import { Dialog, DialogOverlay, DialogPortal, DialogPrimitive as D } from "./dialog";
import { Button } from "./button";
import { toast, Toaster } from "sonner";
import { useTheme } from "../../hooks/useTheme";

interface Actions {
  title?: ReactNode;
  okText?: string;
  cancelText?: string;
  onOk?: () => unknown;
  okButtonProps?: { disabled?: boolean; danger?: boolean };
}
interface WindowProps extends Actions {
  open: boolean;
  children: ReactNode;
  onCancel: () => void;
  width?: number | string;
  footer?: ReactNode;
  styles?: { body: CSSProperties };
  className?: string;
  placement?: "left" | "right";
  confirmLoading?: boolean;
  closable?: boolean;
  afterOpenChange?: (open: boolean) => void;
  afterClose?: () => void;
}
export function WorkspaceDialog({
  open,
  onCancel,
  onOk,
  children,
  title,
  width = 520,
  footer,
  styles,
  className = "",
  placement,
  confirmLoading,
  closable = true,
  okText = "确定",
  cancelText = "取消",
  okButtonProps,
  afterOpenChange,
  afterClose,
}: WindowProps) {
  const last = useRef<HTMLElement | null>(null);
  const showing = useRef(false);
  useEffect(() => {
    if (open !== showing.current) {
      showing.current = open;
      if (!open) afterOpenChange?.(false);
      if (!open) afterClose?.();
    }
  }, [open, afterOpenChange, afterClose]);
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v && !confirmLoading) onCancel();
      }}
    >
      <DialogPortal>
        <DialogOverlay />
        <D.Content
          onEscapeKeyDown={(e) => {
            if (e.isComposing) e.preventDefault();
          }}
          aria-describedby={undefined}
          className={`work-window ${placement ? "work-drawer " + placement : "work-dialog"} ${className}`}
          style={{ width }}
          onOpenAutoFocus={(event) => {
            last.current = document.activeElement as HTMLElement;
            afterOpenChange?.(true);
            if ((event.target as HTMLElement).contains(document.activeElement)) {
              event.preventDefault();
              return;
            }
            const root = event.target as HTMLElement;
            const node =
              root.querySelector<HTMLElement>("[data-cancel], [data-initial]") ??
              root.querySelector<HTMLElement>(
                ".work-body input:not(:disabled):not([type=hidden]), .work-body textarea",
              );
            if (node) {
              event.preventDefault();
              node.focus();
            }
          }}
          onKeyDown={(e) => {
            if (
              e.key === "Escape" &&
              !e.nativeEvent.isComposing &&
              !e.defaultPrevented &&
              !confirmLoading &&
              !document.querySelector(".work-list,.work-menu,.work-popover")
            ) {
              e.preventDefault();
              onCancel();
            }
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (
              !document.querySelector(".work-window:focus-within") &&
              (!document.activeElement || document.activeElement === document.body)
            )
              last.current?.focus({ preventScroll: true });
          }}
        >
          <div className={title ? "work-heading" : "sr-only"}>
            <D.Title>{title ?? (placement ? "导航" : "命令与搜索")}</D.Title>
            {closable && title && (
              <D.Close aria-label="关闭" className="work-x">
                <X />
              </D.Close>
            )}
          </div>
          <div className="work-body" style={styles?.body}>
            {children}
          </div>
          {footer !== null && !placement && (
            <div className="work-footer">
              {footer ?? (
                <>
                  <Button
                    disabled={confirmLoading}
                    onClick={onCancel}
                    data-cancel={className.includes("confirm") ? "" : undefined}
                  >
                    {cancelText}
                  </Button>
                  <Button
                    className="work-accept"
                    variant={okButtonProps?.danger ? "danger" : "primary"}
                    disabled={confirmLoading || okButtonProps?.disabled}
                    icon={confirmLoading ? <LoaderCircle className="animate-spin" /> : <></>}
                    onClick={() => onOk?.()}
                  >
                    {okText}
                  </Button>
                </>
              )}
            </div>
          )}
        </D.Content>
      </DialogPortal>
    </Dialog>
  );
}
export function Sheet({
  placement = "right",
  onClose,
  ...props
}: Omit<WindowProps, "onCancel"> & { onClose: () => void }) {
  return <WorkspaceDialog {...props} placement={placement} onCancel={onClose} />;
}
interface Confirm extends Actions {
  content?: ReactNode;
  autoFocusButton?: "cancel";
}
const ConfirmContext = createContext<(opts: Confirm) => void>(() => {
  throw Error("缺少工作台上下文");
});
export function useFeedback() {
  return { message: toast, modal: { confirm: useContext(ConfirmContext) } };
}
function Confirmation({ config, close }: { config: Confirm; close: () => void }) {
  const [pending, set] = useState(false);
  return (
    <WorkspaceDialog
      {...config}
      className="work-confirm"
      open
      width={390}
      onCancel={close}
      confirmLoading={pending}
      onOk={async () => {
        if (pending) return;
        set(true);
        try {
          await config.onOk?.();
          close();
        } catch (error) {
          set(false);
          toast.error(error instanceof Error ? error.message : "操作失败");
        }
      }}
    >
      {config.content}
    </WorkspaceDialog>
  );
}
export function WorkbenchProvider({ children }: { children: ReactNode }) {
  const [confirm, set] = useState<Confirm>();
  const { mode } = useTheme();
  return (
    <ConfirmContext.Provider value={set}>
      <Tip.Provider delayDuration={350}>{children}</Tip.Provider>
      <Toaster
        theme={mode}
        position="top-center"
        toastOptions={{
          style: { background: "var(--surface)", color: "var(--text)", borderColor: "var(--line-2)" },
        }}
      />
      {confirm && <Confirmation config={confirm} close={() => set(undefined)} />}
    </ConfirmContext.Provider>
  );
}
export function ConfirmAction({
  children,
  onConfirm,
  description,
  ...props
}: Actions & {
  children: ReactElement;
  description?: ReactNode;
  onConfirm: () => unknown;
  cancelButtonProps?: { autoFocus: boolean };
}) {
  const [open, set] = useState(false);
  return (
    <>
      <Slot.Root
        onClick={(e) => {
          e.stopPropagation();
          if (!e.defaultPrevented) set(true);
        }}
      >
        {children}
      </Slot.Root>
      {open && (
        <Confirmation config={{ ...props, content: description, onOk: onConfirm }} close={() => set(false)} />
      )}
    </>
  );
}
interface Item {
  type?: "divider";
  key?: string;
  label?: ReactNode;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  children?: Item[];
  onClick?: () => unknown;
}
export function ActionMenu({
  children,
  menu,
  disabled,
}: {
  children: ReactElement;
  menu: { items: Item[]; onClick?: (info: { key: string }) => void };
  disabled?: boolean;
}) {
  function items(list: Item[]): ReactNode {
    return list.map((i, k) =>
      i.type === "divider" ? (
        <Menu.Separator key={k} className="my-1 border-t border-line" />
      ) : i.children ? (
        <Menu.Sub key={i.key}>
          <Menu.SubTrigger data-menu-id={i.key}>
            {i.label}
            <ChevronRight />
          </Menu.SubTrigger>
          <Menu.Portal>
            <Menu.SubContent className="work-menu">{items(i.children)}</Menu.SubContent>
          </Menu.Portal>
        </Menu.Sub>
      ) : (
        <Menu.Item
          key={i.key}
          data-menu-id={i.key}
          disabled={i.disabled}
          data-danger={i.danger}
          onSelect={() => {
            i.onClick?.();
            menu.onClick?.({ key: i.key! });
          }}
        >
          {i.icon}
          {i.label}
        </Menu.Item>
      ),
    );
  }
  return (
    <Menu.Root>
      <Menu.Trigger disabled={disabled} asChild>
        {children}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content onCloseAutoFocus={e=>{if(document.querySelector(".work-window:focus-within"))e.preventDefault()}} loop className="work-menu" align="end" collisionPadding={8} sideOffset={5}>
          {items(menu.items)}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
export function Popover({
  children,
  content,
  onOpenChange,
}: {
  children: ReactElement;
  content: ReactNode;
  onOpenChange?: (v: boolean) => void;
}) {
  return (
    <Pop.Root onOpenChange={onOpenChange}>
      <Pop.Trigger asChild>{children}</Pop.Trigger>
      <Pop.Portal>
        <Pop.Content className="work-popover" collisionPadding={10} sideOffset={6}>
          {content}
        </Pop.Content>
      </Pop.Portal>
    </Pop.Root>
  );
}
export function Tooltip({ title, children }: { title: ReactNode; children: ReactElement }) {
  return (
    <Tip.Root>
      <Tip.Trigger asChild>{children}</Tip.Trigger>
      <Tip.Portal>
        <Tip.Content className="work-tip" sideOffset={4}>
          {title}
        </Tip.Content>
      </Tip.Portal>
    </Tip.Root>
  );
}
