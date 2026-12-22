/**
 * Reading the uploaded seniority list. PURE: takes the sheet's cells and the
 * staff, says who gets which hours and what couldn't be used. Nothing is
 * guessed: a row that fits two people, or two rows for one person, is reported
 * and left out.
 */

export type SheetCell = string | number | boolean | Date | null | undefined;

export interface SeniorityStaff {
  id: string;
  name: string;
  email: string;
  employeeId: string | null;
  seniorityHours: number | null;
  /** Deactivated people can be matched, but aren't reported as missing. */
  active: boolean;
}

export interface SeniorityMatch {
  userId: string;
  name: string;
  hours: number;
  previousHours: number | null;
  matchedBy: "employee ID" | "email" | "name";
}

export interface SeniorityProblem {
  /** Row number as Excel shows it. */
  row: number;
  who: string;
  reason: string;
}

export type SeniorityListResult =
  | {
      ok: true;
      /** Most hours first. */
      matches: SeniorityMatch[];
      problems: SeniorityProblem[];
      /** Active staff the file doesn't cover; they keep what they have. */
      missing: { userId: string; name: string; hours: number | null }[];
    }
  | { ok: false; error: string };

export const MAX_SENIORITY_ROWS = 5000;
/** More than a working lifetime of hours: a typo or the wrong column. */
export const MAX_SENIORITY_HOURS = 200_000;

const HEADER_SEARCH_ROWS = 20;

type Column = "employeeId" | "email" | "name" | "firstName" | "lastName";

const HEADERS: Record<Column, readonly string[]> = {
  employeeId: ["employeeid", "employeenumber", "employeeno", "employee#", "empid", "empno", "emp#", "staffid", "staffnumber", "id"],
  email: ["email", "emailaddress", "workemail"],
  name: ["name", "fullname", "employeename", "staffname", "employee", "staff", "staffmember", "nurse"],
  firstName: ["firstname", "givenname"],
  lastName: ["lastname", "surname", "familyname"],
};

function text(cell: SheetCell): string {
  return cell === null || cell === undefined || cell instanceof Date ? "" : String(cell).trim();
}

function headerKey(cell: SheetCell): string {
  return text(cell).toLowerCase().replace(/[^a-z0-9#]/g, "");
}

/** The hours column: one naming seniority wins, else the only one naming hours. */
function findHoursColumn(keys: string[]): number | "AMBIGUOUS" | null {
  const hours = keys.flatMap((k, i) => (/hours|hrs/.test(k) ? [i] : []));
  const seniority = hours.filter((i) => keys[i].includes("seniority"));
  if (seniority.length === 1) return seniority[0];
  if (hours.length === 1) return hours[0];
  if (hours.length > 1) return "AMBIGUOUS";
  const plain = keys.indexOf("seniority");
  return plain === -1 ? null : plain;
}

function findHeader(rows: SheetCell[][]) {
  let ambiguous = false;
  for (let r = 0; r < Math.min(rows.length, HEADER_SEARCH_ROWS); r++) {
    const keys = rows[r].map(headerKey);
    const columns: Partial<Record<Column, number>> = {};
    for (const column of Object.keys(HEADERS) as Column[]) {
      const index = keys.findIndex((k) => HEADERS[column].includes(k));
      if (index !== -1) columns[column] = index;
    }
    const identifies =
      columns.employeeId !== undefined ||
      columns.email !== undefined ||
      columns.name !== undefined ||
      (columns.firstName !== undefined && columns.lastName !== undefined);
    if (!identifies) continue;
    const hours = findHoursColumn(keys);
    if (hours === "AMBIGUOUS") ambiguous = true;
    else if (hours !== null) return { row: r, columns, hours };
  }
  return ambiguous ? "AMBIGUOUS" : null;
}

/** "Santos, Maria" and "maria  santos" both become "maria santos". */
function nameKey(name: string): string {
  const [last, first, ...rest] = name.split(",");
  const ordered = first !== undefined && rest.length === 0 ? `${first} ${last}` : name;
  return ordered
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Excel drops leading zeros from numbers, so "00123" and 123 are one ID. */
function idKey(id: string): string {
  return id.toLowerCase().replace(/^0+(?=.)/, "");
}

function parseHours(cell: SheetCell): number | null {
  const value = typeof cell === "number" ? cell : Number(text(cell).replace(/[,\s]/g, "") || NaN);
  return Number.isFinite(value) && value >= 0 && value <= MAX_SENIORITY_HOURS ? value : null;
}

function only<T>(items: T[]): T | null {
  return items.length === 1 ? items[0] : null;
}

export function readSeniorityList(rows: SheetCell[][], staff: SeniorityStaff[]): SeniorityListResult {
  const header = findHeader(rows);
  if (header === "AMBIGUOUS") {
    return {
      ok: false,
      error: "There is more than one hours column. Name the one to use \"Seniority hours\" and upload it again.",
    };
  }
  if (!header) {
    return {
      ok: false,
      error:
        "Couldn't find the columns. The sheet needs a heading row with an hours column (\"Seniority hours\") and an employee ID, email or name column.",
    };
  }
  if (rows.length - header.row - 1 > MAX_SENIORITY_ROWS) {
    return { ok: false, error: `The sheet has more than ${MAX_SENIORITY_ROWS} rows. Upload only the seniority list.` };
  }

  const { columns } = header;
  const at = (row: SheetCell[], column: Column) => (columns[column] === undefined ? "" : text(row[columns[column]!]));
  const problems: SeniorityProblem[] = [];
  const found = new Map<string, { row: number; who: string; match: SeniorityMatch }[]>();

  rows.slice(header.row + 1).forEach((cells, i) => {
    const row = header.row + 2 + i;
    const id = at(cells, "employeeId");
    const email = at(cells, "email").toLowerCase();
    const name = at(cells, "name") || `${at(cells, "firstName")} ${at(cells, "lastName")}`.trim();
    // Blank rows, and a totals line with nobody named on it.
    if (!id && !email && !name) return;
    const who = name || email || id;

    const hours = parseHours(cells[header.hours]);
    if (hours === null) {
      problems.push({ row, who, reason: "The hours aren't a number" });
      return;
    }

    let person: SeniorityStaff | null = null;
    let matchedBy: SeniorityMatch["matchedBy"] = "employee ID";
    if (id) person = only(staff.filter((s) => s.employeeId && idKey(s.employeeId) === idKey(id)));
    if (!person && email) {
      person = only(staff.filter((s) => s.email.toLowerCase() === email));
      matchedBy = "email";
    }
    if (!person && name) {
      const sameName = staff.filter((s) => nameKey(s.name) === nameKey(name));
      if (sameName.length > 1) {
        problems.push({ row, who, reason: "More than one person has this name. Add their employee ID or email" });
        return;
      }
      person = only(sameName);
      matchedBy = "name";
    }
    if (!person) {
      problems.push({ row, who, reason: "Nobody in Staffly matches" });
      return;
    }
    // Same name or email, but the file and Staffly disagree on the ID.
    if (matchedBy !== "employee ID" && id && person.employeeId) {
      problems.push({ row, who, reason: `Employee ID ${id} doesn't match ${person.name}'s ID in Staffly` });
      return;
    }
    const match = { userId: person.id, name: person.name, hours, previousHours: person.seniorityHours, matchedBy };
    found.set(person.id, [...(found.get(person.id) ?? []), { row, who, match }]);
  });

  const matches: SeniorityMatch[] = [];
  found.forEach((entries) => {
    if (entries.length === 1) matches.push(entries[0].match);
    else entries.forEach(({ row, who }) => problems.push({ row, who, reason: "Listed more than once" }));
  });
  matches.sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name));
  problems.sort((a, b) => a.row - b.row);

  const covered = new Set(matches.map((m) => m.userId));
  const missing = staff
    .filter((s) => s.active && !covered.has(s.id))
    .map((s) => ({ userId: s.id, name: s.name, hours: s.seniorityHours }))
    .sort((a, b) => a.name.localeCompare(b.name));

  if (matches.length === 0 && problems.length === 0) return { ok: false, error: "The sheet has headings but no staff rows." };
  return { ok: true, matches, problems, missing };
}
