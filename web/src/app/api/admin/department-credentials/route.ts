import ExcelJS from "exceljs";
import { getCurrentUser } from "@/lib/auth";
import { listDepartments, logActivity } from "@/lib/departments";
import { env } from "@/lib/env";
import { xlsxResponse } from "@/lib/excel";

/**
 * Admin: the credential sheet, one row per department login. Passwords appear
 * only for departments that have not signed in yet; after that only a reset
 * gives a new one.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user?.isAdmin || user.impersonatedBy) return new Response("Admin access is required.", { status: 403 });

  const departments = await listDepartments({}, true);
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Department logins");
  sheet.columns = [
    { header: "Sl No", key: "sl", width: 7 },
    { header: "Department", key: "name", width: 52 },
    { header: "School", key: "school", width: 44 },
    { header: "Campus", key: "campus", width: 12 },
    { header: "HoD Name", key: "hod", width: 30 },
    { header: "HoD Email", key: "email", width: 38 },
    { header: "Username", key: "username", width: 20 },
    { header: "Password", key: "password", width: 22 },
    { header: "Status", key: "status", width: 30 },
  ];
  departments.forEach((d, i) =>
    sheet.addRow({
      sl: i + 1,
      name: d.name,
      school: d.school,
      campus: d.campus,
      hod: d.hodName,
      email: d.hodEmail,
      username: d.username,
      password: d.active ? d.issuedPassword : "",
      status: !d.active ? "Login switched off" : d.signedInAt ? "Signed in (reset to issue a new password)" : d.issuedPassword ? "Not signed in yet" : "Password as in the Office's login sheet",
    }),
  );
  sheet.getRow(1).font = { bold: true, name: "Arial" };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.addRow([]);
  sheet.addRow(["", `Sign in at ${env.baseUrl || "the portal"}/login with the username and password.`]);

  await logActivity(user.email, "departments.credential_sheet");
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return xlsxResponse(Buffer.from(await book.xlsx.writeBuffer()), `Department_Logins_${stamp}.xlsx`);
}
