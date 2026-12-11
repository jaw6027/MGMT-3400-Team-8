export const roles = {
  administrator: ["cases", "moderation", "finance", "accounts", "intelligence"],
  support: ["cases", "moderation"],
  dispute_specialist: ["cases"],
  finance_manager: ["finance", "intelligence"],
};
const priority = ["urgent", "high", "normal", "low"];
const canHandleCases = (role) => roles[role]?.includes("cases");

export function createOperations(db, { fail, text, passwordHash, bootstrap }) {
  const columns = db.prepare("PRAGMA table_info(staff_accounts)").all();
  if (!columns.some((column) => column.name === "role"))
    db.exec(
      "ALTER TABLE staff_accounts ADD COLUMN role TEXT NOT NULL DEFAULT 'administrator'",
    );
  if (!columns.some((column) => column.name === "active"))
    db.exec(
      "ALTER TABLE staff_accounts ADD COLUMN active INTEGER NOT NULL DEFAULT 1",
    );
  db.exec(`
    CREATE TABLE IF NOT EXISTS staff_case_assignments(
      issue_id INTEGER PRIMARY KEY REFERENCES damage_issues(id),
      assigned_to INTEGER REFERENCES staff_accounts(user_id),
      priority TEXT NOT NULL DEFAULT 'normal',
      deadline TEXT
    );
  `);
  if (bootstrap !== null)
    db.prepare(
      "UPDATE staff_accounts SET role='administrator',active=1 WHERE user_id=?",
    ).run(bootstrap);

  function role(user) {
    if (!user || bootstrap === null) return null;
    return (
      db
        .prepare("SELECT role FROM staff_accounts WHERE user_id=? AND active=1")
        .get(user.id)?.role ?? null
    );
  }

  function allowed(user, permission) {
    return Boolean(roles[role(user)]?.includes(permission));
  }

  function accounts(privateFields = false) {
    return db
      .prepare(
        `SELECT s.user_id AS id,u.name,s.role,s.active${privateFields ? ",u.email" : ""}
      FROM staff_accounts s JOIN users u ON u.id=s.user_id ORDER BY u.name,u.id`,
      )
      .all();
  }

  function workload() {
    return db
      .prepare(
        `SELECT s.user_id AS id,u.name,s.role,
      COUNT(CASE WHEN d.status<>'resolved' THEN 1 END) AS open,
      COUNT(CASE WHEN d.status<>'resolved' AND datetime(a.deadline)<CURRENT_TIMESTAMP THEN 1 END) AS overdue,
      COUNT(CASE WHEN d.status='resolved' THEN 1 END) AS resolved
      FROM staff_accounts s JOIN users u ON u.id=s.user_id
      LEFT JOIN staff_case_assignments a ON a.assigned_to=s.user_id
      LEFT JOIN damage_issues d ON d.id=a.issue_id WHERE s.active=1
      GROUP BY s.user_id ORDER BY u.name`,
      )
      .all()
      .filter((row) => canHandleCases(row.role));
  }

  function atomic(fn) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  const audit = db.prepare(
    "INSERT INTO staff_case_events(issue_id,admin_id,action,notes) VALUES(?,?,?,?)",
  );

  function createAccount(body) {
    const name = text(body.name, "Staff name", 80);
    const email = text(body.email, "Staff email", 200).toLowerCase();
    const password = body.password;
    if (
      !Object.hasOwn(roles, body.role) ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof password !== "string" ||
      password.length < 16 ||
      password.length > 128
    )
      fail(
        "Choose a staff role, a dedicated email, and a password of 16 to 128 characters.",
      );
    return atomic(() => {
      if (db.prepare("SELECT 1 FROM users WHERE email=?").get(email))
        fail("Use an unused staff email.", 409);
      const id = db
        .prepare("INSERT INTO users(name,email,password) VALUES(?,?,?)")
        .run(name, email, passwordHash(password)).lastInsertRowid;
      db.prepare("INSERT INTO staff_accounts(user_id,role) VALUES(?,?)").run(
        id,
        body.role,
      );
      return Number(id);
    });
  }

  function updateAccount(id, actorId, body) {
    if (id === bootstrap || id === actorId)
      fail("This staff account cannot be changed here.", 409);
    if (!Object.hasOwn(roles, body.role) || typeof body.active !== "boolean")
      fail("Choose a valid role and account state.");
    atomic(() => {
      if (
        !db
          .prepare("UPDATE staff_accounts SET role=?,active=? WHERE user_id=?")
          .run(body.role, Number(body.active), id).changes
      )
        fail("Staff account not found.", 404);
      db.prepare("DELETE FROM sessions WHERE user_id=?").run(id);
      if (!body.active || !canHandleCases(body.role)) {
        for (const row of db
          .prepare(
            "SELECT a.issue_id FROM staff_case_assignments a JOIN damage_issues d ON d.id=a.issue_id WHERE a.assigned_to=? AND d.status<>'resolved'",
          )
          .all(id)) {
          db.prepare(
            "UPDATE staff_case_assignments SET assigned_to=NULL WHERE issue_id=?",
          ).run(row.issue_id);
          audit.run(
            row.issue_id,
            actorId,
            "triage",
            "Reopened assignment because the assignee's access changed.",
          );
        }
      }
    });
  }

  function disabled(userId) {
    const staff = db
      .prepare("SELECT active FROM staff_accounts WHERE user_id=?")
      .get(userId);
    return Boolean(staff && (!staff.active || bootstrap === null));
  }

  function caseMeta(id) {
    return db
      .prepare(
        `SELECT a.assigned_to,u.name AS assignee,COALESCE(a.priority,'normal') AS priority,
      a.deadline,COALESCE(datetime(a.deadline)<CURRENT_TIMESTAMP,0) AS overdue
      FROM damage_issues d LEFT JOIN staff_case_assignments a ON a.issue_id=d.id
      LEFT JOIN users u ON u.id=a.assigned_to WHERE d.id=?`,
      )
      .get(id);
  }

  function triage(id, actorId, body) {
    if (!priority.includes(body.priority))
      fail("Choose a valid case priority.");
    const deadline =
      body.deadline === "" || body.deadline == null ? null : body.deadline;
    if (
      deadline !== null &&
      (typeof deadline !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(deadline) ||
        !Number.isFinite(Date.parse(deadline)) ||
        new Date(deadline).toISOString() !== deadline.replace("Z", ":00.000Z"))
    )
      fail("Enter a valid escalation deadline in UTC.");
    const assignee =
      body.assignedTo === "" || body.assignedTo == null
        ? null
        : Number(body.assignedTo);
    atomic(() => {
      const issue = db
        .prepare("SELECT status FROM damage_issues WHERE id=?")
        .get(id);
      if (!issue) fail("Support case not found.", 404);
      if (issue.status === "resolved") fail("This case is resolved.", 409);
      const target =
        assignee === null
          ? null
          : accounts().find(
              (person) =>
                person.id === assignee &&
                person.active &&
                canHandleCases(person.role),
            );
      if (assignee !== null && !target)
        fail("Choose an active support or dispute staff member.");
      db.prepare(
        `INSERT INTO staff_case_assignments VALUES(?,?,?,?)
        ON CONFLICT(issue_id) DO UPDATE SET assigned_to=excluded.assigned_to,priority=excluded.priority,deadline=excluded.deadline`,
      ).run(id, assignee, body.priority, deadline);
      audit.run(
        id,
        actorId,
        "triage",
        `Priority ${body.priority}. Assignee ${target?.name ?? "unassigned"}. Deadline ${deadline ?? "none"}.`,
      );
    });
  }

  function claim(actorId) {
    return atomic(() => {
      const row = db
        .prepare(
          `SELECT d.id FROM damage_issues d
        LEFT JOIN staff_case_assignments a ON a.issue_id=d.id
        WHERE d.status<>'resolved' AND a.assigned_to IS NULL
        ORDER BY COALESCE(datetime(a.deadline)<CURRENT_TIMESTAMP,0) DESC,
        CASE a.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'low' THEN 3 ELSE 2 END,
        COALESCE(a.deadline,'9999'),d.id LIMIT 1`,
        )
        .get();
      if (!row) fail("There are no unassigned open cases.", 404);
      db.prepare(
        `INSERT INTO staff_case_assignments(issue_id,assigned_to) VALUES(?,?)
        ON CONFLICT(issue_id) DO UPDATE SET assigned_to=excluded.assigned_to`,
      ).run(row.id, actorId);
      audit.run(row.id, actorId, "triage", "Claimed the next unassigned case.");
      return row.id;
    });
  }

  return {
    role,
    allowed,
    disabled,
    accounts,
    workload,
    createAccount,
    updateAccount,
    caseMeta,
    triage,
    claim,
    caseStaff: () =>
      accounts().filter(
        (person) => person.active && canHandleCases(person.role),
      ),
  };
}
