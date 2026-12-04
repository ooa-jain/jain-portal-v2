"use client";

import { useRouter } from "next/navigation";
import { Select } from "@/components/ui/input";
import { semesterLabel } from "@/lib/semester";

/** Picks the semester the dashboard reports on. */
export function SemesterSelect({ value, options }: { value: string; options: string[] }) {
  const router = useRouter();
  return (
    <Select aria-label="Semester" className="w-auto" value={value} onChange={(e) => router.replace(`/admin?semester=${encodeURIComponent(e.target.value)}`)}>
      {options.map((o) => <option key={o} value={o}>{semesterLabel(o)}</option>)}
    </Select>
  );
}
