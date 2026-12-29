export function duration(s: number) {
  return [
    s >= 3600 ? Math.floor(s / 3600) + " 小时" : "",
    s % 3600 >= 60 ? Math.floor((s % 3600) / 60) + " 分" : "",
    s % 60 || !s ? (s % 60) + " 秒" : "",
  ]
    .filter(Boolean)
    .join(" ");
}
