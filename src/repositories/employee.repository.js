const db = require('../config/db');

const TABLE = 'employees';

async function findByEmployeeCode(employeeCode) {
  const [rows] = await db.execute(
    `SELECT * FROM ${TABLE} WHERE employee_code = ?`,
    [employeeCode],
  );
  return rows[0] ?? null;
}

async function insertTestEmployee({ employeeId, name, department, salary }) {
  await db.execute(
    `INSERT INTO ${TABLE} (employee_code, full_name, department, salary) VALUES (?, ?, ?, ?)`,
    [employeeId, name, department, salary],
  );
}

async function findTestEmployee(employeeId) {
  const [rows] = await db.execute(
    `SELECT employee_code AS employeeId, full_name AS name, department, salary
     FROM ${TABLE} WHERE employee_code = ? AND BINARY employee_code = ?`,
    [employeeId, employeeId],
  );
  return rows[0] ?? null;
}

module.exports = { findByEmployeeCode, insertTestEmployee, findTestEmployee };
