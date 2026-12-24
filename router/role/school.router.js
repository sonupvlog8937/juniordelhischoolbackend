const express = require("express");
const authMiddleware = require('../../auth/auth');
const { 
  getAllSchools, 
  updateSchoolWithId,
  signOut,
  isSchoolLoggedIn, 
  registerSchool, 
  loginSchool, 
  getSchoolOwnData,
  getTopSchools,
  getAllSchoolsPublic,
  getAdmissionSchoolsPublic,
  getSchoolDetailsPublic,
  submitOnlineAdmission,
  getDashboardStats,
} = require("../../controller/role/school.controller");

const router = express.Router();

// ─── PUBLIC ROUTES (No Auth) ──────────────────────────────────────────────────
router.get('/public/top', getTopSchools);
router.get('/public/all', getAllSchoolsPublic);
router.get('/public/admission-schools', getAdmissionSchoolsPublic);
router.get('/public/:id', getSchoolDetailsPublic);
router.post('/public/apply', submitOnlineAdmission);

// ─── AUTH ROUTES ──────────────────────────────────────────────────────────────
router.post('/register', registerSchool);
router.get("/all", getAllSchools);
router.post("/login", loginSchool);
router.patch("/update",authMiddleware(['SCHOOL']), updateSchoolWithId);
router.get(
  "/fetch-single",
  authMiddleware([
    "SCHOOL",
    "PRINCIPAL",
    "VICEPRINCIPAL",
    "VICE_PRINCIPAL",
    "VICEADMIN",
    "VICE_ADMIN",
    "TEACHER",
    "STUDENT",
    "PARENT",
    "ACCOUNTANT",
    "LIBRARIAN",
    "RECEPTIONIST",
  ]),
  getSchoolOwnData
);
router.get("/dashboard/stats",authMiddleware(['SCHOOL']), getDashboardStats);
router.get("/sign-out", signOut);
router.get("/is-login",  isSchoolLoggedIn)

module.exports = router;