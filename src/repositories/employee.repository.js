const db = require('../config/db');

const TABLE = 'employees';

async function findByEmployeeCode(employeeCode) {
  const [rows] = await db.execute(
    `SELECT * FROM ${TABLE} WHERE employee_code = ?`,
    [employeeCode],
  );
  return rows[0] ?? null;
}

module.exports = { findByEmployeeCode };
