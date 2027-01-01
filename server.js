const bufferModule = require("buffer");
if (!bufferModule.SlowBuffer) {
  bufferModule.SlowBuffer = bufferModule.Buffer;
}

require("dotenv").config();

const express = require("express");
const cors = require("cors");
const cookieParser  = require("cookie-parser");
const mongoose = require("mongoose");
const path = require("path");

// ROUTERS
const schoolRouter = require("./router/role/school.router")
const studentRouter = require("./router/role/student.router")
const classRouter = require("./router/class.router")
const subjectRouter = require("./router/subject.router")
const teacherRouter = require('./router/role/teacher.router')
const examRouter =  require('./router/examination.router')
const attendanceRoutes = require('./router/attendance.router');
const periodRoutes = require("./router/period.router");
const noticeRoutes = require("./router/notice.router");
const admissionEnquiryRoutes = require("./router/frontOffice/admissionEnquiry.router");
const visitorBookRoutes      = require("./router/frontOffice/visitorBook.router");
const phoneCallLogRoutes     = require("./router/frontOffice/phoneCallLog.router");
const postalRecordRoutes     = require("./router/frontOffice/postalRecord.router");
const complaintRoutes        = require("./router/frontOffice/complaint.router");
const setupRoutes            = require("./router/frontOffice/setup.router");
const viceAdminRoutes        = require("./router/role/viceAdmin.router");
const homeworkRoutes = require("./router/homework.router");
const studyMaterialRoutes = require("./router/studyMaterial.router");
const leaveRoutes = require("./router/leave.router");
const transportRoutes = require("./router/transport.router");
const libraryRoutes = require("./router/library.router");
const accountantRoutes = require("./router/role/accountant.router");
const parentRoutes = require("./router/role/parent.router");
const superAdminRoutes = require("./router/role/superAdmin.router");
const receptionistRoutes = require("./router/role/receptionist.router");
const librarianRoutes = require("./router/role/librarian.router");
const studentAdmissionRoutes = require('./router/studentInformation/studentAdmission.router');
const studentSettingsRoutes = require('./router/studentInformation/studentSettings.router');
const onlineAdmissionRoutes = require('./router/studentInformation/onlineAdmission.router');
const feeCollectionRoutes = require('./router/feeCollections/feeCollection.router');
const feeDiscountRoutes = require('./router/feeCollections/feeDiscount.router');
const feeCarryForwardRoutes = require('./router/feeCollections/feeCarryForward.router');
const feeAssignmentRoutes = require('./router/feeAssignment.router');
const inventoryDashboardRoutes = require('./router/inventoryDashboard.router');
const passwordResetRoutes = require('./router/passwordReset.router');
const dashboardRoutes = require('./router/dashboard/dashboard.router');
const additionalDashboardRoutes = require('./router/dashboard/additionalDashboard.router');
const masterConfigurationRoutes = require('./router/masterConfiguration.router');
const sectionRoutes = require('./router/section.router');
const communicationRoutes = require('./router/communication.router');
const campusFeedRoutes = require('./router/campusFeed.router');
const eventRoutes = require('./router/event.router');
const studentProfileRoutes = require('./router/studentProfile.router');
const studentActivityRoutes = require('./router/studentActivity.router');
const studentInfoRoutes = require('./router/studentInfo.router');
const studentFeeRoutes = require('./router/studentFee.router');
const studentBankRoutes = require('./router/studentBank.router');
const accountRoutes = require('./router/account.router');
const storeRoomRoutes = require('./router/storeRoom.router');
const inventoryRoutes = require('./router/inventory.router');
const humanResourceRoutes = require('./router/humanResource.router');
const leaveResourceRoutes = require('./router/leaveResource.router');
const timetableResourceRoutes = require('./router/timetableResource.router');
const studentTimetableRoutes = require('./router/studentTimetable.router');
const reportResourceRoutes = require('./router/reportResource.router');
const reportDownloadRoutes = require('./router/reportDownload.router');
const campusFeedEngagementRoutes = require('./router/campusFeedEngagement.router');
const studentLeaveReportRoutes = require('./router/studentLeaveReport.router');
const studentLeaveConsumptionRoutes = require('./router/studentLeaveConsumption.router');
const receiptWiseFeeReportRoutes = require('./router/receiptWiseFeeReport.router');
const feeCollectedReportRoutes = require('./router/feeCollectedReport.router');
const feeDiscountReportRoutes = require('./router/feeDiscountReport.router');
const feeTypeTermWiseReportRoutes = require('./router/feeTypeTermWiseReport.router');
const datewiseFeeCollectedReportRoutes = require('./router/datewiseFeeCollectedReport.router');
const termwiseFeeCollectedReportRoutes = require('./router/termwiseFeeCollectedReport.router');
const feeBalanceReportRoutes = require('./router/feeBalanceReport.router');
const termwiseBalanceReportRoutes = require('./router/termwiseBalanceReport.router');
const feeTypeTermwiseBalanceReportRoutes = require('./router/feeTypeTermwiseBalanceReport.router');
const feeAdjustmentReportRoutes = require('./router/feeAdjustmentReport.router');
const classwiseBalanceSummaryReportRoutes = require('./router/classwiseBalanceSummaryReport.router');
const termWiseFeeReportRoutes = require('./router/termWiseFeeReport.router');
const studentMoreBalanceReportRoutes = require('./router/studentMoreBalanceReport.router');
const feeDueDateReportRoutes = require('./router/feeDueDateReport.router');
const feeRebateReportRoutes = require('./router/feeRebateReport.router');
const deletedFeeReceiptReportRoutes = require('./router/deletedFeeReceiptReport.router');
const sellSummaryReportRoutes = require('./router/sellSummaryReport.router');
const purchaseSummaryReportRoutes = require('./router/purchaseSummaryReport.router');
const inventoryStockReportRoutes = require('./router/inventoryStockReport.router');
const routeStudentReportRoutes = require('./router/routeStudentReport.router');
const transportStoppageFeeReportRoutes = require('./router/transportStoppageFeeReport.router');
const classwiseAttendanceReportRoutes = require('./router/classwiseAttendanceReport.router');
const sectionwiseAttendanceReportRoutes = require('./router/sectionwiseAttendanceReport.router');
const studentAttendanceReportRoutes = require('./router/studentAttendanceReport.router');
const houseWiseStudentReportRoutes = require('./router/houseWiseStudentReport.router');
const attendanceWorkingDaysReportRoutes = require('./router/attendanceWorkingDaysReport.router');
const staffAttendanceReportRoutes = require('./router/staffAttendanceReport.router');
const daywiseStaffAttendanceReportRoutes = require('./router/daywiseStaffAttendanceReport.router');
const staffLeaveReportRoutes = require('./router/staffLeaveReport.router');
const diseReligionReportRoutes = require('./router/diseReligionReport.router');
const diseCategoryReportRoutes = require('./router/diseCategoryReport.router');
const diseGenderReportRoutes = require('./router/diseGenderReport.router');
const hobbyClubReportRoutes = require('./router/hobbyClubReport.router');
const messageReportRoutes = require('./router/messageReport.router');
const totalAdmissionCurrentAcyReportRoutes = require('./router/totalAdmissionCurrentAcyReport.router');
const rbacRoutes = require('./router/rbac.router');
const curriculumPlanningRoutes = require('./router/curriculumPlanning.router');
const examRoutes = require('./router/exam.router');
const classTeacherRoutes = require('./router/classTeacher.router');
const changeArrangementRoutes = require('./router/changeArrangement.router');
const schoolActivityPublicRoutes = require('./router/schoolActivity/public.router');
const schoolActivityComplaintTypeRoutes = require('./router/schoolActivity/complaintType.router');
const schoolActivityComplaintBookRoutes = require('./router/schoolActivity/complaintBook.router');
const schoolActivityPostalRoutes = require('./router/schoolActivity/postal.router');
const schoolActivityVisitorPurposeRoutes = require('./router/schoolActivity/visitorPurpose.router');
const schoolActivityVisitorsBookRoutes = require('./router/schoolActivity/visitorsBook.router');
const schoolActivityGatePassRoutes = require('./router/schoolActivity/gatePass.router');
const schoolActivityAdmissionQueryRoutes = require('./router/schoolActivity/admissionQuery.router');
const schoolActivitySeatMatrixRoutes = require('./router/schoolActivity/seatMatrix.router');
const schoolActivityStudentRegistrationRoutes = require('./router/schoolActivity/studentRegistration.router');
const schoolActivityStudentIdCardRoutes = require('./router/schoolActivity/studentIdCard.router');
const schoolActivityAchievementRoutes = require('./router/schoolActivity/achievement.router');
const { getRouter } = require('./router/genericResource.router');
const { authCheck } = require("./controller/auth.controller");
const { cloudinaryBase64Middleware } = require("./middleware/cloudinaryBase64.middleware");

const app = express();

// middleware 
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use(cookieParser());
const corsOptions = {exposedHeaders:"Authorization"}
app.use(cors(corsOptions));
app.use(cloudinaryBase64Middleware);

// Serve uploaded images (saved in client/public/images)
app.use("/images", express.static(path.join(__dirname, "../client/public/images")));

// Health check (for Render / uptime pings)
app.get("/api/health", (req, res) => {
  res.status(200).json({
    ok: true,
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
});

// MONGODB CONNECTION
const { syncTeacherAcademicsAndCurriculumPermissions } = require("./services/rbacSeed.service");
mongoose.connect(process.env.MONGODB).then(async () => {
    console.log("MongoDb is Connected Successfully.");
    await syncTeacherAcademicsAndCurriculumPermissions().catch((err) => {
        console.error("Teacher RBAC sync failed:", err.message);
    });
}).catch(e=>{
    console.log("MongoDb Error",e)
})



app.use("/api/school", schoolRouter)
app.use("/api/student", studentRouter)
app.use("/api/teacher", teacherRouter)
app.use("/api/class", classRouter)
app.use("/api/subject", subjectRouter)
app.use('/api/examination', examRouter)
app.use('/api/attendance', attendanceRoutes)
app.use('/api/period',  periodRoutes)
app.use('/api/notices', noticeRoutes)
app.use('/api/admission-enquiry', admissionEnquiryRoutes)
app.use('/api/visitor-book',     visitorBookRoutes)
app.use('/api/phone-call-log',   phoneCallLogRoutes)
app.use('/api/postal-record',    postalRecordRoutes)
app.use('/api/complaint',        complaintRoutes)
app.use('/api/setup',            setupRoutes)
app.use('/api/vice-admin',       viceAdminRoutes)
app.use('/api/homework', homeworkRoutes)
app.use('/api/study-material', studyMaterialRoutes)
app.use('/api/leave', leaveRoutes)
app.use('/api/transport', transportRoutes)
app.use('/api/library', libraryRoutes)
app.use('/api/accountant', accountantRoutes)
app.use('/api/parent', parentRoutes)
app.use('/api/super-admin', superAdminRoutes)
app.use('/api/receptionist', receptionistRoutes)
app.use('/api/librarian', librarianRoutes)
app.use('/api/students', studentAdmissionRoutes)
app.use('/api/student-settings', studentSettingsRoutes)
app.use('/api/school/settings', studentSettingsRoutes)
app.use('/api/school/online-admissions', onlineAdmissionRoutes)
app.use('/api/fee-collection', feeCollectionRoutes)
app.use('/api/fee-discounts', feeDiscountRoutes)
app.use('/api/fee-carry-forward', feeCarryForwardRoutes)
app.use('/api/fee-assignment', feeAssignmentRoutes)
app.use('/api/inventory-dashboard', inventoryDashboardRoutes)
app.use('/api/auth', passwordResetRoutes)
app.use('/api/dashboard', dashboardRoutes)
app.use('/api/dashboard', additionalDashboardRoutes)
app.use('/api/master-config', masterConfigurationRoutes)
app.use('/api/sections', sectionRoutes)
app.use('/api/communicate', communicationRoutes)
app.use('/api/campus-feed', campusFeedRoutes)
app.use('/api/events', eventRoutes)
app.use('/api/student-profile', studentProfileRoutes)
app.use('/api/student-activity', studentActivityRoutes)
app.use('/api/student-info', studentInfoRoutes)
app.use('/api/student-fee', studentFeeRoutes)
app.use('/api/student-bank', studentBankRoutes)
app.use('/api/account', accountRoutes)
app.use('/api/store-room', storeRoomRoutes)
app.use('/api/inventory', inventoryRoutes)
app.use('/api/human-resource', humanResourceRoutes)
app.use('/api/leave-resource', leaveResourceRoutes)
app.use('/api/timetable-resource', timetableResourceRoutes)
app.use('/api/student-timetable', studentTimetableRoutes)
app.use('/api/report-resource', reportResourceRoutes)
app.use('/api/report-downloads', reportDownloadRoutes)
app.use('/api/reports/campus-feed-engagement', campusFeedEngagementRoutes)
app.use('/api/reports/student-leave', studentLeaveReportRoutes)
app.use('/api/reports/student-leave-consumption', studentLeaveConsumptionRoutes)
app.use('/api/reports/receipt-wise-fee', receiptWiseFeeReportRoutes)
app.use('/api/reports/fee-collected', feeCollectedReportRoutes)
app.use('/api/reports/fee-discount', feeDiscountReportRoutes)
app.use('/api/reports/fee-type-term-wise', feeTypeTermWiseReportRoutes)
app.use('/api/reports/datewise-fee-collected', datewiseFeeCollectedReportRoutes)
app.use('/api/reports/termwise-fee-collected', termwiseFeeCollectedReportRoutes)
app.use('/api/reports/fee-balance', feeBalanceReportRoutes)
app.use('/api/reports/termwise-balance', termwiseBalanceReportRoutes)
app.use('/api/reports/fee-type-termwise-balance', feeTypeTermwiseBalanceReportRoutes)
app.use('/api/reports/fee-adjustment', feeAdjustmentReportRoutes)
app.use('/api/reports/classwise-balance-summary', classwiseBalanceSummaryReportRoutes)
app.use('/api/reports/term-wise-fee', termWiseFeeReportRoutes)
app.use('/api/reports/student-more-balance', studentMoreBalanceReportRoutes)
app.use('/api/reports/fee-due-date', feeDueDateReportRoutes)
app.use('/api/reports/fee-rebate', feeRebateReportRoutes)
app.use('/api/reports/deleted-fee-receipt', deletedFeeReceiptReportRoutes)
app.use('/api/reports/sell-summary', sellSummaryReportRoutes)
app.use('/api/reports/purchase-summary', purchaseSummaryReportRoutes)
app.use('/api/reports/inventory-stock', inventoryStockReportRoutes)
app.use('/api/reports/route-student', routeStudentReportRoutes)
app.use('/api/reports/transport-stoppage-fee', transportStoppageFeeReportRoutes)
app.use('/api/reports/classwise-attendance', classwiseAttendanceReportRoutes)
app.use('/api/reports/sectionwise-attendance', sectionwiseAttendanceReportRoutes)
app.use('/api/reports/student-attendance', studentAttendanceReportRoutes)
app.use('/api/reports/house-wise-student', houseWiseStudentReportRoutes)
app.use('/api/reports/attendance-with-working-days', attendanceWorkingDaysReportRoutes)
app.use('/api/reports/staff-attendance', staffAttendanceReportRoutes)
app.use('/api/reports/daywise-staff-attendance', daywiseStaffAttendanceReportRoutes)
app.use('/api/reports/staff-leave', staffLeaveReportRoutes)
app.use('/api/reports/dise-religion', diseReligionReportRoutes)
app.use('/api/reports/dise-category', diseCategoryReportRoutes)
app.use('/api/reports/dise-gender', diseGenderReportRoutes)
app.use('/api/reports/hobby-club', hobbyClubReportRoutes)
app.use('/api/reports/message', messageReportRoutes)
app.use('/api/reports/total-admission-current-acy', totalAdmissionCurrentAcyReportRoutes)
app.use('/api/rbac', rbacRoutes)
const transportResourceRoutes = require('./router/transportResource.router');
app.use('/api/transport-resource', transportResourceRoutes)
const hostelResourceRoutes = require('./router/hostelResource.router');
app.use('/api/hostel-resource', hostelResourceRoutes)
const libraryResourceRoutes = require('./router/libraryResource.router');
app.use('/api/library-resource', libraryResourceRoutes)
const onlineClassRoutes = require('./router/onlineClass.router');
app.use('/api/online-class-resource', onlineClassRoutes)
const academicContentRoutes = require('./router/academicContent.router');
app.use('/api/academic-content-resource', academicContentRoutes)
const importExportRoutes = require('./router/importExport.router');
app.use('/api/import-export-resource', importExportRoutes)
const accessControlRoutes = require('./router/accessControl.router');
app.use('/api/access-control-resource', accessControlRoutes)
const parentAccountRoutes = require('./router/parentAccount.router');
app.use('/api/parent-account-resource', parentAccountRoutes)
const myProfileRoutes = require('./router/myProfile.router');
app.use('/api/my-profile', myProfileRoutes)
const websiteConfigurationRoutes = require('./router/websiteConfiguration.router');
app.use('/api/website-configuration-resource', websiteConfigurationRoutes)
const behaviourRoutes = require('./router/behaviour.router');
app.use('/api/behaviour-resource', behaviourRoutes)
app.use('/api/curriculum-planning', curriculumPlanningRoutes)
app.use('/api/exam', examRoutes)
app.use('/api/class-teacher', classTeacherRoutes)
app.use('/api/change-arrangement', changeArrangementRoutes)

// School Activity module
app.use('/api/school-activity/public', schoolActivityPublicRoutes)
app.use('/api/school-activity/complaint-types', schoolActivityComplaintTypeRoutes)
app.use('/api/school-activity/complaint-books', schoolActivityComplaintBookRoutes)
app.use('/api/school-activity/postal', schoolActivityPostalRoutes)
app.use('/api/school-activity/visitor-purposes', schoolActivityVisitorPurposeRoutes)
app.use('/api/school-activity/visitors-book', schoolActivityVisitorsBookRoutes)
app.use('/api/school-activity/gate-pass', schoolActivityGatePassRoutes)
app.use('/api/school-activity/admission-query', schoolActivityAdmissionQueryRoutes)
app.use('/api/school-activity/seat-matrix', schoolActivitySeatMatrixRoutes)
app.use('/api/school-activity/student-registration', schoolActivityStudentRegistrationRoutes)
app.use('/api/school-activity/student-id-card', schoolActivityStudentIdCardRoutes)
app.use('/api/school-activity/achievements', schoolActivityAchievementRoutes)

app.get('/api/auth/check',authCheck)


const PORT = process.env.PORT || 5001;
app.listen(PORT, ()=>{
    console.log("Server is running at port =>",PORT)
})

/**
 * Optional keep-alive ping.
 *
 * NOTE: This cannot prevent Render free-tier cold starts by itself (when the process is asleep,
 * it can't run a timer). Use an external uptime monitor to hit /api/health periodically.
 *
 * To enable internal ping (useful on hosts that don't fully suspend the process):
 * - Set KEEP_ALIVE_URL to your deployed health URL, e.g. https://your-app.onrender.com/api/health
 * - Optionally set KEEP_ALIVE_INTERVAL_MS (default 840000 = 14min)
 */
// const keepAliveUrl = process.env.KEEP_ALIVE_URL;
// const keepAliveIntervalMs = Math.max(
//   parseInt(process.env.KEEP_ALIVE_INTERVAL_MS || "840000", 10) || 840000,
//   60000
// );

// if (keepAliveUrl) {
//   const { request } = keepAliveUrl.startsWith("https:")
//     ? require("https")
//     : require("http");

//   setInterval(() => {
//     try {
//       const req = request(
//         keepAliveUrl,
//         { method: "GET", timeout: 15000, headers: { "User-Agent": "keep-alive" } },
//         (resp) => {
//           // drain data to free socket
//           resp.on("data", () => {});
//           resp.on("end", () => {});
//         }
//       );
//       req.on("timeout", () => req.destroy(new Error("keep-alive timeout")));
//       req.on("error", () => {});
//       req.end();
//     } catch {
//       // ignore
//     }
//   }, keepAliveIntervalMs).unref?.();

//   console.log(`[keep-alive] enabled: ${keepAliveUrl} every ${keepAliveIntervalMs}ms`);
// }