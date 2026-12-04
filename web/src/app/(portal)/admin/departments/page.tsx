import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth";
import { listDepartments } from "@/lib/departments";
import { PageHeader } from "@/components/ui/page";
import { DepartmentsAdmin } from "./departments-client";

export const metadata: Metadata = { title: "Department master" };

/** Department master: every department, its school and campus, and its login. */
export default async function DepartmentsPage({ searchParams }: PageProps<"/admin/departments">) {
  await requireAdmin();
  const params = await searchParams;
  const one = (key: string) => (typeof params[key] === "string" ? String(params[key]).slice(0, 100) : "");
  const departments = await listDepartments({}, true);
  const campuses = [...new Set(["Bengaluru", "Kochi", ...departments.map((d) => d.campus).filter(Boolean)])];

  return (
    <>
      <PageHeader
        title="Department master"
        description="Each department signs in with its own login. The username is the department code; the password is shown here until the department first signs in, then only a reset gives a new one."
      />
      <DepartmentsAdmin
        departments={departments}
        campuses={campuses}
        initial={{ campus: one("campus"), q: one("q"), school: one("school") }}
      />
    </>
  );
}
