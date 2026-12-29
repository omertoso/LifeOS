import { useMemo } from "react";
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, Pencil, Trash2 } from "lucide-react";
import { LEDGER_CATEGORY_EMOJI } from "@lifeos/shared";
import type { LedgerEntry } from "../../lib/types";
import { prettyDay, yuan } from "../../lib/format";
import { Button, Chip } from "../ui";
import { ConfirmAction } from "../ui/overlays";

export function EntryTable({
  rows,
  edit,
  remove,
}: {
  rows: LedgerEntry[];
  edit: (entry: LedgerEntry) => void;
  remove: (id: number) => void;
}) {
  const columns = useMemo<ColumnDef<LedgerEntry>[]>(
    () => [
      { header: "日期", accessorKey: "spentOn", cell: ({ row }) => prettyDay(row.original.spentOn) },
      {
        header: "分类",
        accessorKey: "category",
        cell: ({ row: { original: e } }) => (
          <div className="flex flex-wrap items-center gap-1">
            <span>
              {LEDGER_CATEGORY_EMOJI[e.category] ?? "📦"} {e.category}
            </span>
            {e.externalId && <Chip>钱迹</Chip>}
            {e.project && <Chip tone="blue">{e.project.name}</Chip>}
            {e.memo && <small className="text-mute">{e.memo}</small>}
          </div>
        ),
      },
      {
        header: "金额",
        id: "net",
        accessorFn: (e) => (e.kind === "income" ? e.cents : -e.cents),
        cell: ({ row: { original: e } }) => (
          <span className={"mono field-v " + (e.kind === "income" ? "income" : "")}>
            {e.kind === "income" ? "+" : "-"}
            {yuan(e.cents / 100, false)}
          </span>
        ),
      },
      {
        header: "操作",
        id: "actions",
        enableSorting: false,
        cell: ({ row: { original: e } }) => (
          <div className="flex justify-end">
            <Button variant="icon" ariaLabel="编辑" onClick={() => edit(e)} icon={<Pencil />} />
            <ConfirmAction
              title="删除这笔记录？"
              okText="删除"
              okButtonProps={{ danger: true }}
              onConfirm={() => remove(e.id)}
            >
              <Button variant="icon" ariaLabel="删除" className="is-danger" icon={<Trash2 />} />
            </ConfirmAction>
          </div>
        ),
      },
    ],
    [edit, remove],
  );
  const table = useReactTable({
    columns,
    data: rows,
    getRowId: (r) => String(r.id),
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });
  return (
    <div className="overflow-x-auto">
      <table className="ledger-grid" aria-label="流水明细">
        <thead>
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id}>
              {group.headers.map((header) => {
                const col = header.column,
                  dir = col.getIsSorted(),
                  Icon = dir === "asc" ? ArrowUp : dir === "desc" ? ArrowDown : ArrowUpDown;
                const title = flexRender(col.columnDef.header, header.getContext());
                return (
                  <th key={header.id} aria-sort={dir === "asc" ? "ascending" : dir ? "descending" : undefined}>
                    {col.getCanSort() ? (
                      <button className="inline-flex items-center gap-1" onClick={col.getToggleSortingHandler()}>
                        {title}
                        <Icon />
                      </button>
                    ) : (
                      title
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row) => (
            <tr key={row.id}>
              {row.getVisibleCells().map((cell) => (
                <td key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
