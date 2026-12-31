const mongoose = require("mongoose");

const base = {
  school: { type: mongoose.Schema.Types.ObjectId, ref: "School", required: true, index: true },
  status: { type: String, enum: ["Active", "Inactive", "Pending", "Completed", "Draft", "Scheduled", "Issued", "Approved", "Rejected", "Applied", "Promoted", "Paid", "Partial", "Generated"], default: "Active" },
  createdBy: { type: mongoose.Schema.Types.ObjectId, default: null },
};
const ts = { timestamps: true };
const S = (fields, indexes = []) => {
  const schema = new mongoose.Schema({ ...base, ...fields }, ts);
  indexes.forEach((idx) => schema.index(idx));
  return schema;
};

// terms
const ExamTerm = mongoose.model("ExamTerm", S({
  name: { type: String, required: true, trim: true },
  description: { type: String, default: "", trim: true },
  session: { type: String, required: true, trim: true },
  startDate: Date, endDate: Date, order: { type: Number, default: 0 },
}, [{ school: 1, session: 1 }]));

// common-type / type
const nameDesc = { name: { type: String, required: true, trim: true }, code: { type: String, default: "", trim: true }, description: { type: String, default: "", trim: true } };
const ExamCommonType = mongoose.model("ExamCommonType", S({
  ...nameDesc,
  weightage: { type: Number, default: 0 },
}, [{ school: 1, name: 1 }]));
const ExamType = mongoose.model("ExamType", S({
  ...nameDesc,
  commonType: { type: String, default: "", trim: true },
  maxMarks: { type: Number, default: 0 },
  duration: { type: Number, default: 0 },
}, [{ school: 1, name: 1 }]));

// grading-system (grading pattern: grade bands — grs: grade, min %, points, description)
const ExamGradingSystem = mongoose.model("ExamGradingSystem", S({
  name: { type: String, required: true, trim: true },
  description: { type: String, default: "", trim: true },
  session: { type: String, default: "", trim: true },
  grades: [{
    grade: String,
    minMarks: Number,
    maxMarks: Number,
    minPercentage: Number,
    gradePoint: Number,
    remark: String,
    description: String,
  }],
}, [{ school: 1, name: 1 }]));

// system (class-wise exam system with subjects — grs examssytem: grading link + signature)
const ExamSystem = mongoose.model("ExamSystem", S({
  name: { type: String, default: "", trim: true },
  description: { type: String, default: "", trim: true },
  reportCardDesign: { type: String, default: "Standard (Results page summary)", trim: true },
  classId: { type: mongoose.Schema.Types.ObjectId, ref: "Class", default: null },
  className: { type: String, default: "", trim: true },
  section: { type: String, default: "", trim: true },
  examType: { type: String, default: "", trim: true },
  term: { type: String, default: "", trim: true },
  session: { type: String, default: "", trim: true },
  gradingSystem: { type: String, default: "", trim: true },
  gradingSystemId: { type: mongoose.Schema.Types.ObjectId, ref: "ExamGradingSystem", default: null },
  signatureTitle: { type: String, default: "", trim: true },
  signatureImage: { type: String, default: "", trim: true },
  subjects: [{ subjectName: String, examType: String, maxMarks: Number, passMarks: Number }],
  classAssignments: [{
    classId: { type: mongoose.Schema.Types.ObjectId, ref: "Class", default: null },
    className: String,
    sectionId: { type: mongoose.Schema.Types.ObjectId, ref: "Section", default: null },
    section: { type: String, default: "" },
    enabled: { type: Boolean, default: true },
  }],
  subjectAssignments: [{
    classId: { type: mongoose.Schema.Types.ObjectId, ref: "Class", default: null },
    className: { type: String, default: "", trim: true },
    sectionId: { type: mongoose.Schema.Types.ObjectId, ref: "Section", default: null },
    section: { type: String, default: "", trim: true },
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: "Subject", default: null },
    subjectName: String,
    type: { type: String, enum: ["Core", "Optional", "Additional"], default: "Core" },
    examType: String,
    maxMarks: { type: Number, default: 100 },
    passMarks: { type: Number, default: 33 },
    enabled: { type: Boolean, default: true },
  }],
  termAssignments: [{
    term: String,
    termType: { type: String, default: "", trim: true },
    examType: { type: String, default: "", trim: true },
    appShow: { type: Boolean, default: false },
    enabled: { type: Boolean, default: true },
  }],
  examTypeAssignments: [{
    term: String,
    examType: String,
    description: { type: String, default: "", trim: true },
    categories: { type: [String], default: [] },
    weightage: { type: Number, default: 0, min: 0, max: 100 },
    appShow: { type: Boolean, default: false },
    order: { type: Number, default: 0 },
    enabled: { type: Boolean, default: true },
  }],
  coScholasticAssignments: [{
    areaId: { type: mongoose.Schema.Types.ObjectId, ref: "CoScholasticArea", default: null },
    area: String,
    category: { type: String, default: "", trim: true },
    description: { type: String, default: "", trim: true },
    grades: { type: [String], default: [] },
    enabled: { type: Boolean, default: true },
  }],
}, [{ school: 1, className: 1, session: 1 }]));

// co-scholastic grade / area
const CoScholasticGrade = mongoose.model("CoScholasticGrade", S({
  name: { type: String, required: true, trim: true },
  gradePoint: { type: Number, default: 0 },
  description: { type: String, default: "", trim: true },
  grades: [{
    grade: String,
    minPercentage: Number,
    gradePoint: Number,
    description: String,
  }],
}, [{ school: 1, name: 1 }]));
const CoScholasticArea = mongoose.model("CoScholasticArea", S({
  name: { type: String, required: true, trim: true },
  description: { type: String, default: "", trim: true },
  gradingSystemId: { type: mongoose.Schema.Types.ObjectId, ref: "CoScholasticGrade", default: null },
  gradingSystem: { type: String, default: "", trim: true },
}, [{ school: 1, name: 1 }]));

// schedule (exam schedule with subject-wise dates — grs /exam/exams)
const ExamSchedule = mongoose.model("ExamSchedule", S({
  examSystemId: { type: mongoose.Schema.Types.ObjectId, ref: "ExamSystem", default: null },
  examName: { type: String, required: true, trim: true },
  examType: { type: String, default: "", trim: true },
  className: { type: String, required: true, trim: true },
  section: { type: String, default: "", trim: true },
  session: { type: String, required: true, trim: true },
  startDate: Date, endDate: Date,
  seating: { type: String, default: "", trim: true },
  tag: { type: String, default: "", trim: true },
  additionalInfo: { type: String, default: "", trim: true },
  subjects: [{
    subjectName: String,
    date: Date,
    startTime: String,
    endTime: String,
    duration: Number,
    maxMarks: Number,
    passingMarks: Number,
    convertedMaxMarks: Number,
    seating: String,
    tag: String,
    tagTestId: String,
    additionalInfo: String,
  }],
}, [{ school: 1, session: 1 }]));

// questions (online exam question bank — grs /exam/upload-questions)
const ExamQuestion = mongoose.model("ExamQuestion", S({
  examName: { type: String, required: true, trim: true },
  className: { type: String, default: "", trim: true },
  section: { type: String, default: "", trim: true },
  subject: { type: String, default: "", trim: true },
  session: { type: String, default: "", trim: true },
  questionType: { type: String, enum: ["MCQ", "Short", "Long", "TrueFalse", "FillBlank", "Other", ""], default: "MCQ" },
  question: { type: String, required: true },
  options: [{ text: String, isCorrect: Boolean }],
  correctAnswer: { type: String, default: "", trim: true },
  marks: { type: Number, default: 1 },
  difficulty: { type: String, enum: ["Easy", "Medium", "Hard", ""], default: "" },
  source: { type: String, enum: ["Manual", "Excel", ""], default: "Manual" },
  image: { type: String, default: "", trim: true },
  fileUrl: { type: String, default: "", trim: true },
}, [{ school: 1, examName: 1 }]));

// online-exam
const OnlineExam = mongoose.model("OnlineExam", S({
  title: { type: String, required: true, trim: true },
  examType: { type: String, default: "", trim: true },
  className: { type: String, default: "", trim: true },
  section: { type: String, default: "", trim: true },
  subject: { type: String, default: "", trim: true },
  session: { type: String, default: "", trim: true },
  date: Date, duration: Number, totalMarks: Number,
  link: { type: String, default: "", trim: true },
  image: { type: String, default: "", trim: true },
  fileUrl: { type: String, default: "", trim: true },
}));

// hall-ticket (grs /exam/hallticket — print config fields included)
const HallTicket = mongoose.model("HallTicket", S({
  studentId: { type: mongoose.Schema.Types.ObjectId, ref: "StudentAdmission", default: null },
  classId: { type: mongoose.Schema.Types.ObjectId, ref: "Class", default: null },
  studentName: { type: String, required: true, trim: true },
  admissionNo: { type: String, default: "", trim: true },
  rollNumber: { type: String, default: "", trim: true },
  className: { type: String, default: "", trim: true },
  section: { type: String, default: "", trim: true },
  examName: { type: String, required: true, trim: true },
  examType: { type: String, default: "", trim: true },
  examSubject: { type: String, default: "", trim: true },
  fatherName: { type: String, default: "", trim: true },
  motherName: { type: String, default: "", trim: true },
  contactNo: { type: String, default: "", trim: true },
  seating: { type: String, default: "", trim: true },
  examSubjects: [{
    subjectName: String,
    date: Date,
    startTime: String,
    endTime: String,
    duration: Number,
    seating: String,
  }],
  session: { type: String, default: "", trim: true },
  date: Date,
  startTime: { type: String, default: "", trim: true },
  duration: { type: Number, default: 0 },
  hallTicketNo: { type: String, default: "", trim: true },
  studentImage: { type: String, default: "", trim: true },
  username: { type: String, default: "", trim: true },
  // print config
  showClassTeacherSign: { type: Boolean, default: true },
  showExamInchargeSign: { type: Boolean, default: true },
  showPrincipalSign: { type: Boolean, default: true },
  showInvigilatorSign: { type: Boolean, default: true },
  showHallTicketNoValue: { type: Boolean, default: true },
  showStudentImage: { type: Boolean, default: true },
  showStartTime: { type: Boolean, default: true },
  showDuration: { type: Boolean, default: true },
  showFatherName: { type: Boolean, default: true },
  showMotherName: { type: Boolean, default: true },
  showAdmissionNo: { type: Boolean, default: true },
  showClass: { type: Boolean, default: true },
  showSection: { type: Boolean, default: true },
  showRollNumber: { type: Boolean, default: true },
  showSeating: { type: Boolean, default: true },
  showContactNo: { type: Boolean, default: false },
  showUsername: { type: Boolean, default: true },
  showRegistrationDescription: { type: Boolean, default: false },
  showNote: { type: Boolean, default: true },
  ticketsPerPage: { type: Number, default: 1 },
  noteInHindi: { type: Boolean, default: false },
  note: { type: String, default: "", trim: true },
}, [{ school: 1, session: 1 }]));

const studentFields = {
  studentId: { type: mongoose.Schema.Types.ObjectId, ref: "StudentAdmission", default: null },
  studentName: { type: String, required: true, trim: true },
  admissionNo: { type: String, default: "", trim: true },
  rollNumber: { type: String, default: "", trim: true },
  className: { type: String, default: "", trim: true },
  section: { type: String, default: "", trim: true },
  subject: { type: String, default: "", trim: true },
  session: { type: String, default: "", trim: true },
};

// marks-multi-subject (bulk marks entry — grs examsystemmarksbulk)
const MarksMultiSubject = mongoose.model("MarksMultiSubject", S({
  examName: { type: String, required: true, trim: true },
  examType: { type: String, default: "", trim: true },
  term: { type: String, default: "", trim: true },
  className: { type: String, required: true, trim: true },
  section: { type: String, default: "", trim: true },
  session: { type: String, required: true, trim: true },
  source: { type: String, enum: ["Manual", "Excel", ""], default: "Manual" },
  entries: [{
    studentName: String, admissionNo: String, rollNumber: String,
    subject: String, maxMarks: Number, obtainedMarks: Number,
    percentage: Number, grade: String, gradePoint: Number, remark: String,
  }],
}, [{ school: 1, session: 1 }]));

// subject-remarks-all / subject-remarks (grs subject-remarks — term/exam-wise)
const SubjectRemarksAll = mongoose.model("SubjectRemarksAll", S({
  examName: { type: String, default: "", trim: true },
  examType: { type: String, default: "", trim: true },
  term: { type: String, default: "", trim: true },
  className: { type: String, required: true, trim: true },
  section: { type: String, default: "", trim: true },
  session: { type: String, required: true, trim: true },
  source: { type: String, enum: ["Manual", "Excel", ""], default: "Manual" },
  remarks: [{ studentName: String, admissionNo: String, rollNumber: String, subject: String, remark: String }],
}));
const SubjectRemarks = mongoose.model("SubjectRemarks", S({
  ...studentFields,
  term: { type: String, default: "", trim: true },
  examType: { type: String, default: "", trim: true },
  subject: { type: String, required: true, trim: true },
  remark: { type: String, required: true, trim: true },
}, [{ school: 1, studentId: 1 }]));

// marks (single subject marks)
const ExamMarks = mongoose.model("ExamMarks", S({
  ...studentFields,
  examName: { type: String, required: true, trim: true },
  examType: { type: String, default: "", trim: true },
  term: { type: String, default: "", trim: true },
  subject: { type: String, required: true, trim: true },
  maxMarks: { type: Number, default: 100 },
  obtainedMarks: { type: Number, default: 0 },
  percentage: { type: Number, default: 0 },
  grade: { type: String, default: "", trim: true },
  gradePoint: { type: Number, default: 0 },
  isAbsent: { type: Boolean, default: false },
  remark: { type: String, default: "", trim: true },
}, [{ school: 1, session: 1 }]));

// co-scholastic-marks (grs examsystemcomarks — term-wise columns)
const CoScholasticMarks = mongoose.model("CoScholasticMarks", S({
  ...studentFields,
  term: { type: String, default: "", trim: true },
  examType: { type: String, default: "", trim: true },
  area: { type: String, required: true, trim: true },
  grade: { type: String, default: "", trim: true },
  gradePoint: { type: Number, default: 0 },
  remark: { type: String, default: "", trim: true },
}, [{ school: 1, session: 1 }]));

// approaches-to-learning (IB ATL skills assessment)
const ApproachesToLearning = mongoose.model("ApproachesToLearning", S({
  ...studentFields,
  term: { type: String, default: "", trim: true },
  examType: { type: String, default: "", trim: true },
  skillCategory: { type: String, required: true, trim: true },
  skillCluster: { type: String, default: "", trim: true },
  level: { type: String, default: "", trim: true },
  remark: { type: String, default: "", trim: true },
}, [{ school: 1, session: 1 }, { school: 1, studentId: 1, term: 1, skillCategory: 1 }]));

// marks-report / report-card
const MarksReport = mongoose.model("MarksReport", S({
  className: { type: String, required: true, trim: true },
  session: { type: String, required: true, trim: true },
  examName: { type: String, required: true, trim: true },
  generatedAt: { type: Date, default: Date.now },
}));
const ReportCard = mongoose.model("ReportCard", S({
  ...studentFields,
  term: { type: String, default: "", trim: true },
  examName: { type: String, default: "", trim: true },
  examType: { type: String, default: "", trim: true },
  totalMarks: { type: Number, default: 0 },
  maxMarks: { type: Number, default: 0 },
  percentage: { type: Number, default: 0 },
  grade: { type: String, default: "", trim: true },
  gradePoint: { type: Number, default: 0 },
  rank: { type: Number, default: 0 },
  result: { type: String, enum: ["Pass", "Fail", "Absent", ""], default: "" },
  // grs termwisereportcard — computed detail payload + display options
  subjects: [{ subject: String, obtainedMarks: Number, maxMarks: Number, percentage: Number, grade: String, gradePoint: Number, remark: String }],
  coScholastic: [{ area: String, grade: String, gradePoint: Number, remark: String }],
  attendance: { type: Number, default: 0 },
  remarks: { type: String, default: "", trim: true },
  classTeacherRemark: { type: String, default: "", trim: true },
  principalRemark: { type: String, default: "", trim: true },
  options: { type: mongoose.Schema.Types.Mixed, default: {} },
}, [{ school: 1, session: 1 }]));

// promote-structure / test-assignment / bulk-attendance-update / system-config
const PromoteStructure = mongoose.model("PromoteStructure", S({
  fromSession: { type: String, required: true, trim: true },
  toSession: { type: String, required: true, trim: true },
  className: { type: String, required: true, trim: true },
}));
const testAssigneeSchema = new mongoose.Schema({
  studentId: { type: mongoose.Schema.Types.ObjectId, ref: "StudentAdmission", default: null },
  studentName: { type: String, required: true, trim: true },
  admissionNo: { type: String, default: "", trim: true },
  rollNumber: { type: String, default: "", trim: true },
  section: { type: String, default: "", trim: true },
  mobile: { type: String, default: "", trim: true },
  email: { type: String, default: "", trim: true },
  accessToken: { type: String, required: true, trim: true },
  assignedAt: { type: Date, default: Date.now },
  status: { type: String, enum: ["Assigned", "In Progress", "Completed", "Absent", "Expired"], default: "Assigned" },
  startedAt: { type: Date, default: null },
  submittedAt: { type: Date, default: null },
  attempts: { type: Number, default: 0, min: 0 },
  timeSpentSeconds: { type: Number, default: 0, min: 0 },
  score: { type: Number, default: null },
  maxScore: { type: Number, default: 0, min: 0 },
  percentage: { type: Number, default: null },
  passed: { type: Boolean, default: null },
  answers: [{
    questionId: { type: mongoose.Schema.Types.ObjectId, ref: "ExamQuestion", default: null },
    answer: { type: String, default: "" },
    isCorrect: { type: Boolean, default: null },
    marksAwarded: { type: Number, default: 0 },
  }],
  remark: { type: String, default: "", trim: true, maxlength: 300 },
}, { _id: true });

const TestAssignment = mongoose.model("TestAssignment", S({
  title: { type: String, required: true, trim: true },
  testCode: { type: String, required: true, trim: true },
  sourceType: { type: String, enum: ["QuestionBank", "OnlineExam", "External"], default: "External" },
  onlineExamId: { type: mongoose.Schema.Types.ObjectId, ref: "OnlineExam", default: null },
  questionBankExam: { type: String, default: "", trim: true },
  questionIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "ExamQuestion" }],
  externalLink: { type: String, default: "", trim: true },
  classId: { type: mongoose.Schema.Types.ObjectId, ref: "Class", default: null },
  className: { type: String, default: "", trim: true },
  section: { type: String, default: "", trim: true },
  subject: { type: String, default: "", trim: true },
  term: { type: String, default: "", trim: true },
  examType: { type: String, default: "", trim: true },
  session: { type: String, default: "", trim: true },
  instructions: { type: String, default: "", trim: true },
  date: Date,
  startAt: Date,
  dueAt: Date,
  durationMinutes: { type: Number, default: 30, min: 1, max: 600 },
  questionsCount: { type: Number, default: 0, min: 0 },
  totalMarks: { type: Number, default: 0, min: 0 },
  passingMarks: { type: Number, default: 0, min: 0 },
  shuffleQuestions: { type: Boolean, default: false },
  showResultImmediately: { type: Boolean, default: true },
  allowMultipleAttempts: { type: Boolean, default: false },
  maxAttempts: { type: Number, default: 1, min: 1, max: 20 },
  assignees: { type: [testAssigneeSchema], default: [] },
  studentsCount: { type: Number, default: 0 },
  completedCount: { type: Number, default: 0 },
  stats: {
    total: { type: Number, default: 0 },
    completed: { type: Number, default: 0 },
    inProgress: { type: Number, default: 0 },
    pending: { type: Number, default: 0 },
    absent: { type: Number, default: 0 },
    passed: { type: Number, default: 0 },
    avgScore: { type: Number, default: 0 },
    avgPercentage: { type: Number, default: 0 },
    highestScore: { type: Number, default: null },
    lowestScore: { type: Number, default: null },
  },
  status: { type: String, enum: ["Draft", "Active", "Scheduled", "Completed", "Closed", "Inactive"], default: "Active", trim: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
}, [
  { school: 1, testCode: 1 },
  { "assignees.accessToken": 1 },
  { school: 1, session: 1, className: 1 },
]));
// bulk-attendance-update — one sheet per class + section + session + term.
// Stores working days / present days per student; used by report cards as the
// authoritative exam attendance (overrides daily attendance when present).
const bulkAttendanceRowSchema = new mongoose.Schema({
  studentId: { type: mongoose.Schema.Types.ObjectId, ref: "StudentAdmission", default: null },
  studentName: { type: String, default: "", trim: true },
  admissionNo: { type: String, default: "", trim: true },
  rollNumber: { type: String, default: "", trim: true },
  workingDays: { type: Number, default: 0, min: 0 },
  presentDays: { type: Number, default: 0, min: 0 },
  absentDays: { type: Number, default: 0, min: 0 },
  percentage: { type: Number, default: 0, min: 0, max: 100 },
  remark: { type: String, default: "", trim: true, maxlength: 200 },
}, { _id: false });
const BulkAttendanceUpdate = mongoose.model("BulkAttendanceUpdate", S({
  className: { type: String, required: true, trim: true },
  classId: { type: mongoose.Schema.Types.ObjectId, ref: "Class", default: null },
  section: { type: String, default: "", trim: true },
  session: { type: String, required: true, trim: true },
  term: { type: String, default: "", trim: true },
  examName: { type: String, default: "", trim: true },
  date: Date,
  totalWorkingDays: { type: Number, default: 0, min: 0 },
  students: { type: [bulkAttendanceRowSchema], default: [] },
  stats: {
    students: { type: Number, default: 0 },
    filled: { type: Number, default: 0 },
    avgPercentage: { type: Number, default: 0 },
    shortage: { type: Number, default: 0 },
    threshold: { type: Number, default: 75 },
  },
  locked: { type: Boolean, default: false },
  lockedAt: { type: Date, default: null },
  lockedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
}, [{ school: 1, className: 1, section: 1, session: 1, term: 1 }]));

// working-days — template of total working days per session + term (optionally per class)
const ExamWorkingDays = mongoose.model("ExamWorkingDays", S({
  name: { type: String, default: "", trim: true },
  session: { type: String, required: true, trim: true },
  term: { type: String, required: true, trim: true },
  classNames: { type: [String], default: [] }, // empty = applies to all classes
  workingDays: { type: Number, required: true, min: 0, max: 366 },
  startDate: Date,
  endDate: Date,
  excludeSundays: { type: Boolean, default: true },
  excludeHolidays: { type: Boolean, default: true },
  remarks: { type: String, default: "", trim: true },
}, [{ school: 1, session: 1, term: 1 }]));
const SystemConfig = mongoose.model("SystemConfig", S({
  name: { type: String, required: true, trim: true },
  key: { type: String, default: "", trim: true },
  value: { type: String, default: "", trim: true },
  description: { type: String, default: "", trim: true },
}, [{ school: 1, name: 1 }]));

// report-card-config — settings + design for the Report Card & Progress Report module.
// Scoped per school + optional class/section/session (empty scope = global default).
const ReportCardConfig = mongoose.model("ReportCardConfig", S({
  scopeClass: { type: String, default: "", trim: true },
  scopeSection: { type: String, default: "", trim: true },
  scopeSession: { type: String, default: "", trim: true },
  // visibility / behaviour flags — every key controls a field on the generated card
  studentFilters: { type: mongoose.Schema.Types.Mixed, default: {} },   // { attendanceTerm, showRank, searchStudents }
  examSettings: { type: mongoose.Schema.Types.Mixed, default: {} },      // exams, overall, overallGrade, examGrade, termTotal, showWeightage, showRemarks, subjectRemarks, termTotalGrade, maxMarks
  coScholastic: { type: mongoose.Schema.Types.Mixed, default: {} },      // { enabled, gradingComment, assessment, gradeDisplay, comment }
  studentInfo: { type: mongoose.Schema.Types.Mixed, default: {} },       // motherName, fatherName, dob, admissionNo, studentName, rollNumber, contactNumber, profileImage, height, weight, signature, boardLogo, showAttendance, classTeacherSignature
  otherSettings: { type: mongoose.Schema.Types.Mixed, default: {} },     // showPromotedClass, showDate, registrationDescription, affiliationNumber, principalSignature, parentSignature
  conversion: { type: mongoose.Schema.Types.Mixed, default: {} },        // { enabled, mode, slope, intercept, cap, rules[] }
  weightage: { type: [mongoose.Schema.Types.Mixed], default: [] },       // [{ label, examName, term, examType, weightage }]
  formats: { type: mongoose.Schema.Types.Mixed, default: {} },           // { cbse, progress, standard, converted, weightage, kg, general }
  design: { type: mongoose.Schema.Types.Mixed, default: {} },            // headerColor, textColor, tableHeaderColor, accentColor, schoolName, address, phone, email, logo, boardLogo
  remarks: { type: String, default: "", trim: true },
}, [{ school: 1, scopeClass: 1, scopeSession: 1 }]));

// report-card-generation — audit log of generated report batches
const ReportCardGeneration = mongoose.model("ReportCardGeneration", S({
  className: { type: String, default: "", trim: true },
  section: { type: String, default: "", trim: true },
  subject: { type: String, default: "", trim: true },
  session: { type: String, default: "", trim: true },
  examName: { type: String, default: "", trim: true },
  format: { type: String, default: "", trim: true },
  studentCount: { type: Number, default: 0 },
  studentIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "StudentAdmission" }],
  generatedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
}, [{ school: 1, session: 1 }]));

module.exports = {
  ExamTerm, ExamCommonType, ExamType, ExamGradingSystem, ExamSystem,
  CoScholasticGrade, CoScholasticArea, ExamSchedule, OnlineExam, HallTicket,
  MarksMultiSubject, SubjectRemarksAll, SubjectRemarks, ExamMarks,
  CoScholasticMarks, ApproachesToLearning, MarksReport, ReportCard, PromoteStructure,
  TestAssignment, BulkAttendanceUpdate, SystemConfig, ExamQuestion,
  ReportCardConfig, ReportCardGeneration, ExamWorkingDays,
};
