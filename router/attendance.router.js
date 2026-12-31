const express = require('express');
const router = express.Router();
const {
  markAttendance,
  getAttendance,
  checkAttendance,
  getSchoolAttendanceOverview,
  getTeacherClassAttendanceOverview,
  getDailyAttendanceSheet,
  saveDailyAttendanceSheet,
  getMyMonthlyAttendance,
} = require('../controller/attendance.controller');
const { markAbsentUserStatus } = require('../controller/markAbsentUserStatus.controller');
const authMiddleware = require('../auth/auth')
// Mark attendance
router.post('/mark',authMiddleware(['TEACHER']) , markAttendance);
router.get('/sheet', authMiddleware(['SCHOOL', 'TEACHER', 'VICEADMIN', 'VICE_ADMIN', 'STUDENT', 'PARENT']), getDailyAttendanceSheet);
router.post('/sheet/save', authMiddleware(['SCHOOL', 'TEACHER', 'VICEADMIN', 'VICE_ADMIN']), saveDailyAttendanceSheet);
router.get('/school/overview', authMiddleware(['SCHOOL']), getSchoolAttendanceOverview);
router.post('/school/mark-absent', authMiddleware(['SCHOOL']), markAbsentUserStatus);
router.get('/class/:classId/overview', authMiddleware(['TEACHER', 'SCHOOL']), getTeacherClassAttendanceOverview);
router.get('/check/:classId', authMiddleware(['TEACHER']), checkAttendance)
router.get('/my-monthly', authMiddleware(['SCHOOL', 'STUDENT', 'PARENT']), getMyMonthlyAttendance);
router.get('/:studentId',authMiddleware(['TEACHER', 'STUDENT','SCHOOL']),  getAttendance);
module.exports = router;
