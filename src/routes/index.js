const { Router } = require('express');
const healthRouter   = require('./health.routes');
const employeeRouter = require('./employee.routes');
const invoiceRouter  = require('./invoice.routes');
const trafficRouter  = require('./traffic.routes');
const testEmployees  = require('./testEmployees.routes');

const router = Router();

router.use('/health',       healthRouter);
router.use('/demo/employee', employeeRouter);
router.use('/demo/invoices', invoiceRouter);
router.use('/traffic',      trafficRouter);
router.use('/demo/employees', testEmployees);

module.exports = router;
