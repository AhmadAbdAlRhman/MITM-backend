const { Router } = require('express');
const { createTestEmployee, getTestEmployee } = require('../services/employee.service');

const router = Router();
const testId = /^EMP_TEST_[A-Z0-9]{1,21}$/;
const testLabel = /^Synthetic [A-Za-z0-9][A-Za-z0-9 -]{0,89}$/;
const salaryFormat = /^\d{1,8}(?:\.\d{1,2})?$/;
const allowedFields = ['employeeId', 'name', 'department', 'salary'];

function fail(res, status, message) {
  return res.status(status).json({ success: false, message });
}

router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.post('/', async (req, res) => {
  if (req.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return fail(res, 415, 'Content-Type must be application/json.');
  }

  const { employeeId, name, department, salary } = req.body ?? {};
  if (typeof employeeId !== 'string' || !testId.test(employeeId)
    || typeof name !== 'string' || !testLabel.test(name)
    || typeof department !== 'string' || !testLabel.test(department)
    || typeof salary !== 'number' || salary <= 0 || !salaryFormat.test(String(salary))
    || Object.keys(req.body ?? {}).some(field => !allowedFields.includes(field))) {
    return fail(res, 400, 'Use an EMP_TEST_ ID, Synthetic-prefixed labels, and a positive salary with up to two decimal places.');
  }

  try {
    const data = await createTestEmployee({ employeeId, name, department, salary: salary.toFixed(2) });
    return res.status(201).json({ success: true, data });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return fail(res, 409, 'Test employee ID already exists.');
    }
    // SQL driver errors can contain submitted values.
    throw new Error('Could not create test employee.');
  }
});

router.get('/:employeeId', async (req, res) => {
  const { employeeId } = req.params;
  if (!testId.test(employeeId)) {
    return fail(res, 400, 'Use a valid EMP_TEST_ employee ID.');
  }

  let data;
  try {
    data = await getTestEmployee(employeeId);
  } catch {
    throw new Error('Could not retrieve test employee.');
  }

  if (!data) return fail(res, 404, 'Test employee not found.');
  return res.json({ success: true, data });
});

module.exports = router;
