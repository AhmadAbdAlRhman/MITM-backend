const employeeRepository = require('../repositories/employee.repository');

async function getEmployeeByCode(employeeCode) {
  return employeeRepository.findByEmployeeCode(employeeCode);
}

async function createTestEmployee(employee) {
  await employeeRepository.insertTestEmployee(employee);
  return employee;
}

function getTestEmployee(employeeId) {
  return employeeRepository.findTestEmployee(employeeId);
}

module.exports = { getEmployeeByCode, createTestEmployee, getTestEmployee };
