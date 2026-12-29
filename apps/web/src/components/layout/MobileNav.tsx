import { Sheet } from "@/components/ui/overlays";
import { SideNav } from "./SideNav";

/**
 * 窄屏导航抽屉（<1024 时替代常驻侧栏）。
 *
 */
export function MobileNav({
  open,
  onClose,
  current,
  onNavigate,
  onSearch,
  onPrefetch,
}: {
  open: boolean;
  onClose: () => void;
  current: string;
  onNavigate: (key: string) => void;
  onSearch: () => void;
  onPrefetch: (key: string) => void;
}) {
  return (
    <Sheet
      className="side-drawer"
      placement="left"
      width="min(310px, 88vw)"
      open={open}
      onClose={onClose}
      styles={{ body: { padding: 0 } }}
    >
      <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
        <SideNav onDismiss={onClose} current={current} onNavigate={onNavigate} onSearch={onSearch} onPrefetch={onPrefetch} />
      </div>
    </Sheet>
  );
}
