const request = require('supertest');

jest.mock('../src/config/db', () => ({ execute: jest.fn() }));
jest.mock('../src/utils/logger', () => ({ info: jest.fn(), error: jest.fn() }));

const app = require('../src/app');
const db = require('../src/config/db');
const logger = require('../src/utils/logger');
const path = '/api/demo/employees';
const payload = {
  employeeId: 'EMP_TEST_A123',
  name: 'Synthetic Employee',
  department: 'Synthetic Research',
  salary: 75000.25,
};
const saved = { ...payload, salary: '75000.25' };

beforeEach(() => {
  jest.resetAllMocks();
});

it('creates an employee with a parameterized insert and keeps body fields out of logs', async () => {
  db.execute.mockResolvedValueOnce([{ affectedRows: 1 }]);
  const response = await request(app).post(path).send(payload).expect(201);
  expect(response.body).toEqual({ success: true, data: saved });
  expect(response.headers['cache-control']).toBe('no-store');
  expect(db.execute).toHaveBeenCalledTimes(1);
  expect(db.execute).toHaveBeenCalledWith(
    expect.stringMatching(/INSERT INTO employees .* VALUES \(\?, \?, \?, \?\)/),
    Object.values(saved),
  );
  expect(JSON.stringify(logger.info.mock.calls)).not.toContain(payload.name);
  const traffic = await request(app).get('/api/traffic').expect(200);
  expect(JSON.stringify(traffic.body)).not.toContain(payload.name);
});

it.each(Object.keys(payload))('rejects a missing %s field', async field => {
  const body = { ...payload };
  delete body[field];
  await request(app).post(path).send(body).expect(400);
  expect(db.execute).not.toHaveBeenCalled();
});

it.each([0, -1, 0.001, 100000000, '100', null])('rejects invalid salary %j', async salary => {
  await request(app).post(path).send({ ...payload, salary }).expect(400);
  expect(db.execute).not.toHaveBeenCalled();
});

it.each([
  { employeeId: 'EMP_1001' },
  { name: 'Ordinary Employee' },
  { department: 'Research' },
  { email: 'synthetic@example.test' },
])('rejects invalid or extra fields %j', async fields => {
  await request(app).post(path).send({ ...payload, ...fields }).expect(400);
  expect(db.execute).not.toHaveBeenCalled();
});

it('rejects non-JSON and oversized JSON', async () => {
  await request(app).post(path).type('text').send('plain text').expect(415);
  await request(app).post(path).send({ ...payload, name: 'x'.repeat(10240) }).expect(413);
  expect(db.execute).not.toHaveBeenCalled();
});

it('returns 409 for duplicate employee IDs', async () => {
  db.execute.mockRejectedValueOnce(Object.assign(new Error('duplicate'), { code: 'ER_DUP_ENTRY' }));
  await request(app).post(path).send(payload).expect(409);
});

it('handles insert failures without exposing driver details', async () => {
  db.execute.mockRejectedValueOnce(new Error(payload.name));
  const response = await request(app).post(path).send(payload).expect(500);
  expect(response.body.message).toBe('Could not create test employee.');
  expect(JSON.stringify(logger.error.mock.calls)).not.toContain(payload.name);
});

it('retrieves only the experiment columns for the requested test ID', async () => {
  db.execute.mockResolvedValueOnce([[saved]]);
  const response = await request(app).get(path + '/' + payload.employeeId).expect(200);
  expect(response.body).toEqual({ success: true, data: saved });
  expect(db.execute).toHaveBeenCalledWith(
    expect.stringMatching(/SELECT employee_code AS employeeId, full_name AS name, department, salary/),
    [payload.employeeId, payload.employeeId],
  );
});

it('returns 404 when the test employee does not exist', async () => {
  db.execute.mockResolvedValueOnce([[]]);
  await request(app).get(path + '/' + payload.employeeId).expect(404);
});

it.each(['EMP_1001', 'EMP_TEST_', 'EMP_TEST_A%0A', 'emp_test_A'])('rejects ID %s before querying', async id => {
  await request(app).get(path + '/' + id).expect(400);
  expect(db.execute).not.toHaveBeenCalled();
});

it('handles retrieval failures', async () => {
  db.execute.mockRejectedValueOnce(new Error('driver failure'));
  const response = await request(app).get(path + '/' + payload.employeeId).expect(500);
  expect(response.body.message).toBe('Could not retrieve test employee.');
});
