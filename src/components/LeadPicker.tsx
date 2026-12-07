"use client";

/** Rõ trách nhiệm: chọn 1 phòng CHỦ TRÌ trong các phòng được giao; các phòng còn lại là PHỐI HỢP. */
export function LeadPicker({
  depts,
  value,
  onChange,
  id,
  compact,
}: {
  depts: { id: number; code: string; name?: string }[];
  value: number | null | undefined;
  onChange: (id: number) => void;
  id: string;
  compact?: boolean;
}) {
  if (depts.length < 2) return null;
  const lead = depts.find((d) => d.id === value) ?? depts[0];
  const others = depts.filter((d) => d.id !== lead.id);
  return (
    <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-[#F5F3FF] px-2.5 py-1.5 ${compact ? "text-xs" : "text-[13px]"}`}>
      <label htmlFor={id} className="font-semibold text-violet-700">
        Phòng chủ trì
      </label>
      <select
        id={id}
        value={lead.id}
        onChange={(e) => onChange(Number(e.target.value))}
        className="rounded-md border border-violet-200 bg-white px-1.5 py-0.5 font-medium text-ink"
      >
        {depts.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name ? `${d.code} — ${d.name}` : d.code}
          </option>
        ))}
      </select>
      <span className="text-muted">
        · Phối hợp: <b className="font-medium text-ink">{others.map((d) => d.code).join(", ")}</b>
      </span>
    </div>
  );
}

/** "Chủ trì: TCHCQT · Phối hợp: QLDT, TCKT" — phòng đầu tiên là phòng chủ trì. */
export function leadText(depts: { code: string }[]) {
  if (depts.length < 2) return depts[0]?.code ?? "";
  return `Chủ trì: ${depts[0].code} · Phối hợp: ${depts.slice(1).map((d) => d.code).join(", ")}`;
}
