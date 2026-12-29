import type { CalendarEvent, Task, TimeSlot } from "../../lib/types";
import { timeSlot } from "../../lib/calendar";

export type Entry = { kind: "task"; data: Task; continuation?: boolean } | { kind: "event"; data: CalendarEvent };
export type DayEntries = { day: string; items: Entry[] };
export const isDone = (item: Entry) => item.kind === "task" && !!item.data.doneAt;
export const itemId = (item: Entry) => item.kind + item.data.id;
export const isContinuation = (item: Entry) => item.kind === "task" && Boolean(item.continuation);
export const entrySlot = (item: Entry) => isContinuation(item) ? null : timeSlot(item.data);

// 一组相互重叠的时间段共用列宽，紧邻而不重叠的安排可以复用同一列。
type Block = TimeSlot & { item: Entry; lane: number; lanes: number };
export function layoutBlocks(items: Entry[]) {
  const blocks: Block[] = [];
  for (const item of items) {
    const slot = entrySlot(item);
    if (slot) blocks.push({ item, ...slot, lane: 0, lanes: 1 });
  }
  blocks.sort((a, b) => a.startMinute - b.startMinute || b.endMinute - a.endMinute);
  const ends: number[] = [];
  let groupStart = 0;
  let groupEnd = 0;
  const closeGroup = (index: number) => {
    for (let i = groupStart; i < index; i++) blocks[i]!.lanes = ends.length;
    ends.length = 0;
    groupStart = index;
  };
  blocks.forEach((block, index) => {
    if (block.startMinute >= groupEnd) closeGroup(index);
    const free = ends.findIndex(end => end <= block.startMinute);
    block.lane = free < 0 ? ends.length : free;
    ends[block.lane] = block.endMinute;
    groupEnd = Math.max(groupEnd, block.endMinute);
  });
  closeGroup(blocks.length);
  return blocks;
}

export function selection(anchor: number, cursor: number): TimeSlot {
  const clamp = (n: number) => Math.max(0, Math.min(1440, n));
  const start = Math.min(1425, clamp(Math.floor(anchor / 15) * 15));
  if (Math.abs(cursor - anchor) < 4) return { startMinute: start, endMinute: clamp(start + 60) };
  const end = clamp(Math.round(cursor / 15) * 15);
  return end < start
    ? { startMinute: end, endMinute: start }
    : { startMinute: start, endMinute: Math.max(start + 15, end) };
}
