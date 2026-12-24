const { RBAC_CATALOG, PERMISSION_ACTIONS } = require("../config/rbacCatalog");
const Role = require("../model/rbac/Role.model");
const Permission = require("../model/rbac/Permission.model");
const RolePermission = require("../model/rbac/RolePermission.model");

const DEFAULT_28_ROLES = [
  // Management Roles
  { key: "super_admin", name: "Super Admin", category: "Management", isSystem: true, isSuperAdmin: true, description: "Full unrestricted access across all modules, roles, and system configuration." },
  { key: "school_admin", name: "School Admin", category: "Management", isSystem: true, isSuperAdmin: false, description: "Full school operations except Super Admin-only system settings and privilege escalation." },
  { key: "principal", name: "Principal", category: "Management", isSystem: true, isSuperAdmin: false, description: "Academic leadership, approvals, management reports, and read-only financial/operational oversight." },
  { key: "vice_principal", name: "Vice Principal", category: "Management", isSystem: true, isSuperAdmin: false, description: "Academic coordination, discipline, leave, timetable, and limited student/staff management." },
  { key: "school_administrator", name: "School Administrator", category: "Management", isSystem: true, isSuperAdmin: false, description: "Administrative operations, front office, parent accounts, transport, and administrative reports." },

  // Academic Roles
  { key: "academic_coordinator", name: "Academic Coordinator", category: "Academic", isSystem: true, isSuperAdmin: false, description: "Curriculum planning, timetable, academics, exam oversight, and academic reports." },
  { key: "hod", name: "HOD", category: "Academic", isSystem: true, isSuperAdmin: false, description: "Department-level academics, curriculum, exam marks, and department reports." },
  { key: "class_teacher", name: "Class Teacher", category: "Academic", isSystem: true, isSuperAdmin: false, description: "Assigned class attendance, student info, leave, homework, marks, behaviour, and reports." },
  { key: "subject_teacher", name: "Subject Teacher", category: "Academic", isSystem: true, isSuperAdmin: false, description: "Assigned subject teaching, homework, exam marks, online classes, and view-only reports." },
  { key: "teacher", name: "Teacher", category: "Academic", isSystem: true, isSuperAdmin: false, description: "Assigned classes and subjects only; no fee, accounts, HR, or system settings access." },
  { key: "exam_controller", name: "Exam Controller", category: "Academic", isSystem: true, isSuperAdmin: false, description: "Full examination operations, marks, report cards, exam reports, and exam data import/export." },

  // Finance and Admission Roles
  { key: "accountant", name: "Accountant", category: "Finance & Admission", isSystem: true, isSuperAdmin: false, description: "Student fees, student bank, accounts, fee reminders, and financial reports." },
  { key: "admission_manager", name: "Admission Manager", category: "Finance & Admission", isSystem: true, isSuperAdmin: false, description: "Admissions, enquiries, registrations, parent accounts, and admission reports." },
  { key: "receptionist", name: "Receptionist", category: "Finance & Admission", isSystem: true, isSuperAdmin: false, description: "Front desk, visitors, gate pass, postal, enquiries, registrations, and complaints." },

  // HR and Operational Roles
  { key: "hr_manager", name: "HR Manager", category: "HR & Operational", isSystem: true, isSuperAdmin: false, description: "Full HR, payroll, staff leave approvals, staff communication, and staff reports." },
  { key: "hr_executive", name: "HR Executive", category: "HR & Operational", isSystem: true, isSuperAdmin: false, description: "Staff records, staff attendance, leave requests, and view-only HR reports." },
  { key: "librarian", name: "Librarian", category: "HR & Operational", isSystem: true, isSuperAdmin: false, description: "Library book catalog, issue logs, library dashboard, and basic student/staff lookup." },
  { key: "transport_manager", name: "Transport Manager", category: "HR & Operational", isSystem: true, isSuperAdmin: false, description: "Transport routes, vehicles, stoppages, transport fee view, and transport reports." },
  { key: "transport_incharge", name: "Transport Incharge", category: "HR & Operational", isSystem: true, isSuperAdmin: false, description: "Assigned routes and vehicles, route student SMS, and view-only transport reports." },
  { key: "hostel_warden", name: "Hostel Warden", category: "HR & Operational", isSystem: true, isSuperAdmin: false, description: "Hostel management, hostel students, leave requests, and hostel behaviour." },
  { key: "inventory_manager", name: "Inventory Manager", category: "HR & Operational", isSystem: true, isSuperAdmin: false, description: "Inventory, store room, purchase-related accounts, and inventory reports." },
  { key: "store_keeper", name: "Store Keeper", category: "HR & Operational", isSystem: true, isSuperAdmin: false, description: "Store room stock, receiving/issuing transactions, and view-only inventory reports." },
  { key: "lab_assistant", name: "Lab Assistant", category: "HR & Operational", isSystem: true, isSuperAdmin: false, description: "Lab inventory items, lab store room stock, and basic student lookup." },

  // Support Roles
  { key: "it_administrator", name: "IT Administrator", category: "Support", isSystem: true, isSuperAdmin: false, description: "Technical user management, import/export, website config, and technical master settings." },
  { key: "counsellor", name: "Counsellor", category: "Support", isSystem: true, isSuperAdmin: false, description: "Student counselling, behaviour, assigned complaints, and restricted reports." },
  { key: "nurse", name: "Nurse", category: "Support", isSystem: true, isSuperAdmin: false, description: "Basic student info, health-related profile records, and relevant incidents." },

  // Portal Roles
  { key: "parent", name: "Parent", category: "Portal", isSystem: true, isSuperAdmin: false, description: "Own child info, attendance, exams, fees, homework, leave, and communication." },
  { key: "student", name: "Student", category: "Portal", isSystem: true, isSuperAdmin: false, description: "Own profile, attendance, exams, fees (view), library, homework, and leave." },
];

const emptyActions = () =>
  PERMISSION_ACTIONS.reduce((acc, a) => {
    acc[a] = false;
    return acc;
  }, {});

const makeActions = (list = []) => {
  const obj = emptyActions();
  for (const a of list) {
    if (a in obj) obj[a] = true;
  }
  return obj;
};

const FULL = ["view", "add", "edit", "delete", "approve", "reject", "export", "import", "print"];
const CRUD_EXP = ["view", "add", "edit", "delete", "export", "print"];
const CRUD = ["view", "add", "edit", "delete"];
const VIEW_ONLY = ["view"];
const VIEW_PRINT_EXP = ["view", "export", "print"];
const VIEW_EDIT = ["view", "edit"];
const VIEW_ADD_EDIT = ["view", "add", "edit"];
const VIEW_APPROVE = ["view", "approve", "reject"];

function grantModule(map, moduleKey, actions, includeSuperAdminOnly = false) {
  const mod = RBAC_CATALOG.find((m) => m.moduleKey === moduleKey);
  if (!mod) return;
  for (const sub of mod.submodules) {
    if (!includeSuperAdminOnly && sub.key === "student_info.online_admission") continue;
    map[sub.key] = makeActions(actions);
  }
}

function grantSubmodules(map, submoduleKeys, actions) {
  for (const k of submoduleKeys) {
    map[k] = makeActions(actions);
  }
}

function buildDefaultPermissionsForRole(roleKey) {
  const map = {};

  if (roleKey === "super_admin") {
    for (const mod of RBAC_CATALOG) grantModule(map, mod.moduleKey, FULL, true);
    return map;
  }

  if (roleKey === "school_admin") {
    for (const mod of RBAC_CATALOG) grantModule(map, mod.moduleKey, FULL);
    // Restrict Super Admin-only sensitive master config & access control delete/super escalation
    grantSubmodules(
      map,
      [
        "master_configuration.app_version",
        "master_configuration.online_payment",
        "master_configuration.biometric_device",
        "master_configuration.school_config",
      ],
      VIEW_ONLY
    );
    grantSubmodules(map, ["access_control.control"], ["view", "add", "edit"]);
    return map;
  }

  if (roleKey === "principal") {
    grantModule(map, "dashboards", VIEW_PRINT_EXP);
    grantModule(map, "academics", ["view", "approve", "reject", "print"]);
    grantModule(map, "communicate", CRUD_EXP);
    grantModule(map, "campus_feed", FULL);
    grantModule(map, "student_profile", ["view", "approve", "reject", "print"]);
    grantModule(map, "school_activity", ["view", "approve", "reject", "print"]);
    grantModule(map, "student_info", ["view", "approve", "reject", "export", "print"]);
    grantModule(map, "student_fee", VIEW_PRINT_EXP);
    grantModule(map, "exam", ["view", "approve", "reject", "export", "print"]);
    grantModule(map, "accounts", VIEW_PRINT_EXP);
    grantModule(map, "human_resource", VIEW_PRINT_EXP);
    grantModule(map, "leave", ["view", "approve", "reject", "export", "print"]);
    grantModule(map, "curriculum_planning", ["view", "approve", "reject", "print"]);
    grantModule(map, "report", VIEW_PRINT_EXP);
    grantModule(map, "timetable", ["view", "approve", "print"]);
    grantModule(map, "transport", VIEW_ONLY);
    grantModule(map, "hostel", VIEW_ONLY);
    grantModule(map, "library", VIEW_ONLY);
    grantModule(map, "online_classes", VIEW_ONLY);
    grantModule(map, "academic_content", VIEW_ONLY);
    grantModule(map, "behaviour", ["view", "approve", "reject", "print"]);
    return map;
  }

  if (roleKey === "vice_principal") {
    grantSubmodules(map, ["dashboards.dashboard", "dashboards.common", "dashboards.analytics", "dashboards.staff", "dashboards.complaint"], VIEW_ONLY);
    grantModule(map, "academics", CRUD_EXP);
    grantModule(map, "communicate", CRUD_EXP);
    grantModule(map, "student_profile", ["view", "edit", "approve", "reject", "print"]);
    grantModule(map, "school_activity", ["view", "add", "edit", "approve", "reject", "print"]);
    grantModule(map, "student_info", ["view", "add", "edit", "approve", "reject", "export", "print"]);
    grantModule(map, "exam", ["view", "add", "edit", "approve", "reject", "export", "print"]);
    grantModule(map, "leave", ["view", "approve", "reject", "print"]);
    grantModule(map, "curriculum_planning", ["view", "add", "edit", "approve", "reject"]);
    grantModule(map, "report", VIEW_PRINT_EXP);
    grantModule(map, "timetable", CRUD_EXP);
    grantModule(map, "online_classes", VIEW_ADD_EDIT);
    grantModule(map, "academic_content", VIEW_ADD_EDIT);
    grantModule(map, "behaviour", FULL);
    return map;
  }

  if (roleKey === "school_administrator") {
    grantSubmodules(map, ["dashboards.dashboard", "dashboards.common", "dashboards.analytics", "dashboards.follow_up", "dashboards.complaint", "dashboards.visitor"], VIEW_ONLY);
    grantModule(map, "school_activity", CRUD_EXP);
    grantModule(map, "student_info", ["view", "add", "edit", "export", "print"]);
    grantModule(map, "student_profile", VIEW_ONLY);
    grantModule(map, "communicate", CRUD_EXP);
    grantModule(map, "parent_accounts", CRUD);
    grantModule(map, "transport", ["view", "add", "edit", "print"]);
    grantSubmodules(
      map,
      [
        "report.downloads",
        "report.total_admission_current_acy",
        "report.house_wise_student",
        "report.dise_religion",
        "report.dise_category",
        "report.dise_gender",
        "report.route_student",
        "report.message",
      ],
      VIEW_PRINT_EXP
    );
    return map;
  }

  if (roleKey === "academic_coordinator") {
    grantSubmodules(map, ["dashboards.dashboard", "dashboards.common", "dashboards.analytics"], VIEW_ONLY);
    grantModule(map, "academics", CRUD_EXP);
    grantModule(map, "student_info", VIEW_PRINT_EXP);
    grantModule(map, "student_profile", ["view", "edit", "approve", "reject", "print"]);
    grantModule(map, "exam", ["view", "add", "edit", "approve", "export", "print"]);
    grantModule(map, "curriculum_planning", FULL);
    grantModule(map, "timetable", FULL);
    grantModule(map, "online_classes", CRUD_EXP);
    grantModule(map, "academic_content", CRUD_EXP);
    grantSubmodules(
      map,
      [
        "report.classwise_attendance",
        "report.sectionwise_attendance",
        "report.student_attendance",
        "report.attendance_working_days",
        "report.student_leave",
        "report.student_leave_consumption",
      ],
      VIEW_PRINT_EXP
    );
    return map;
  }

  if (roleKey === "hod") {
    grantSubmodules(map, ["dashboards.dashboard", "dashboards.common", "dashboards.staff"], VIEW_ONLY);
    grantModule(map, "academics", VIEW_ADD_EDIT);
    grantModule(map, "student_info", VIEW_ONLY);
    grantSubmodules(map, ["exam.marks", "exam.marks_multi_subject", "exam.subject_remarks", "exam.subject_remarks_all", "exam.marks_report", "exam.report_card", "exam.test_assignment"], ["view", "add", "edit", "print"]);
    grantModule(map, "curriculum_planning", CRUD_EXP);
    grantSubmodules(map, ["timetable.view_active"], VIEW_ONLY);
    grantModule(map, "online_classes", VIEW_ADD_EDIT);
    grantModule(map, "academic_content", CRUD_EXP);
    grantSubmodules(map, ["report.classwise_attendance", "report.sectionwise_attendance", "report.student_attendance", "report.attendance_working_days"], VIEW_PRINT_EXP);
    return map;
  }

  if (roleKey === "class_teacher") {
    grantSubmodules(map, ["dashboards.dashboard", "dashboards.common"], VIEW_ONLY);
    grantSubmodules(
      map,
      [
        "student_info.current",
        "student_info.attendance",
        "student_info.attendance_message",
        "student_info.leave_apply",
        "student_info.leave_records",
        "student_info.remarks",
        "student_info.performance",
      ],
      ["view", "add", "edit", "approve", "reject", "print"]
    );
    grantSubmodules(map, ["student_profile.all_entries", "student_profile.sports_profile"], VIEW_ADD_EDIT);
    grantSubmodules(
      map,
      [
        "communicate.group_message",
        "communicate.particular_student",
        "communicate.homework",
        "communicate.holidays",
        "communicate.events",
        "communicate.academic_calendar",
        "communicate.birthday",
        "communicate.circular",
      ],
      VIEW_ADD_EDIT
    );
    grantSubmodules(
      map,
      [
        "exam.marks",
        "exam.marks_multi_subject",
        "exam.subject_remarks",
        "exam.subject_remarks_all",
        "exam.co_scholastic_marks",
        "exam.marks_report",
        "exam.report_card",
        "exam.test_assignment",
      ],
      ["view", "add", "edit", "print"]
    );
    grantSubmodules(map, ["behaviour.quick_log", "behaviour.class_roster", "behaviour.my_escalations", "behaviour.staff_student"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["timetable.view_active"], VIEW_ONLY);
    grantModule(map, "academic_content", VIEW_ADD_EDIT);
    grantSubmodules(map, ["online_classes.course", "online_classes.lesson_report", "online_classes.live_class", "online_classes.my_classrooms"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["report.student_attendance", "report.attendance_working_days", "report.student_leave", "report.student_leave_consumption"], VIEW_PRINT_EXP);
    return map;
  }

  if (roleKey === "subject_teacher" || roleKey === "teacher") {
    grantSubmodules(map, ["dashboards.staff"], VIEW_ONLY);
    grantSubmodules(map, ["academics.subject", "academics.student_timetable", "academics.teachers_timetable"], VIEW_ONLY);
    grantSubmodules(map, ["student_info.current", "student_info.remarks", "student_info.performance"], VIEW_ONLY);
    grantSubmodules(map, ["student_info.attendance"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["communicate.homework", "communicate.circular", "communicate.events", "communicate.academic_calendar"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["exam.marks", "exam.subject_remarks", "exam.test_assignment", "exam.marks_report"], ["view", "add", "edit", "print"]);
    grantSubmodules(map, ["behaviour.quick_log", "behaviour.my_escalations"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["timetable.view_active"], VIEW_ONLY);
    grantSubmodules(map, ["online_classes.course", "online_classes.live_class", "online_classes.my_classrooms"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["academic_content.upload_content"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["report.student_attendance", "report.attendance_working_days", "report.classwise_attendance", "report.sectionwise_attendance"], VIEW_ONLY);
    return map;
  }

  if (roleKey === "exam_controller") {
    grantSubmodules(map, ["dashboards.dashboard", "dashboards.common", "dashboards.analytics"], VIEW_ONLY);
    grantModule(map, "exam", FULL);
    grantModule(map, "student_info", VIEW_PRINT_EXP);
    grantModule(map, "academics", VIEW_ONLY);
    grantModule(map, "timetable", VIEW_PRINT_EXP);
    grantSubmodules(map, ["report.attendance_working_days", "report.student_attendance", "report.classwise_attendance", "report.sectionwise_attendance"], VIEW_PRINT_EXP);
    grantSubmodules(map, ["import_export.student_data"], ["view", "import", "export"]);
    return map;
  }

  if (roleKey === "accountant") {
    grantSubmodules(map, ["dashboards.dashboard", "dashboards.accounts", "dashboards.fee_assignment"], VIEW_ONLY);
    grantModule(map, "student_fee", FULL);
    grantModule(map, "student_bank", FULL);
    grantModule(map, "accounts", FULL);
    grantModule(map, "inventory", VIEW_ONLY);
    grantSubmodules(
      map,
      [
        "report.receipt_wise_fee",
        "report.fee_collected",
        "report.fee_discount",
        "report.fee_type_term_wise",
        "report.datewise_fee_collected",
        "report.termwise_fee_collected",
        "report.fee_balance",
        "report.termwise_balance",
        "report.fee_type_termwise_balance",
        "report.fee_adjustment",
        "report.classwise_balance_summary",
        "report.term_wise_fee",
        "report.student_more_balance",
        "report.fee_due_date",
        "report.fee_rebate",
        "report.deleted_fee_receipt",
        "report.sell_summary",
        "report.purchase_summary",
        "report.transport_stoppage_fee",
      ],
      VIEW_PRINT_EXP
    );
    grantSubmodules(map, ["communicate.group_message", "communicate.particular_student", "communicate.particular_number_sms"], VIEW_ADD_EDIT);
    return map;
  }

  if (roleKey === "admission_manager") {
    grantSubmodules(map, ["dashboards.dashboard", "dashboards.common", "dashboards.follow_up", "dashboards.visitor"], VIEW_ONLY);
    grantSubmodules(map, ["school_activity.admission_query", "school_activity.seat_matrix", "school_activity.enquiry_qr_code", "school_activity.student_registration", "school_activity.student_id_card", "school_activity.achievements"], CRUD_EXP);
    grantSubmodules(map, ["student_info.admission", "student_info.current", "student_info.all_details", "student_info.leaving_certificate", "student_info.promote"], CRUD_EXP);
    grantModule(map, "parent_accounts", CRUD);
    grantSubmodules(map, ["communicate.particular_student", "communicate.particular_number_sms", "communicate.particular_email", "communicate.circular"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["report.total_admission_current_acy", "report.house_wise_student", "report.dise_religion", "report.dise_category", "report.dise_gender", "report.message"], VIEW_PRINT_EXP);
    grantSubmodules(map, ["student_profile.all_entries"], VIEW_ONLY);
    return map;
  }

  if (roleKey === "receptionist") {
    grantSubmodules(map, ["dashboards.dashboard", "dashboards.visitor", "dashboards.complaint", "dashboards.follow_up"], VIEW_ONLY);
    grantSubmodules(
      map,
      [
        "school_activity.admission_query",
        "school_activity.student_registration",
        "school_activity.visitors_books",
        "school_activity.visitor_qr_code",
        "school_activity.vistor_purposes",
        "school_activity.gate_pass",
        "school_activity.postal",
        "school_activity.complaint_books",
        "school_activity.complaint_type",
      ],
      ["view", "add", "edit", "print"]
    );
    grantSubmodules(map, ["communicate.particular_number_sms", "communicate.particular_email", "communicate.circular", "communicate.events", "communicate.holidays"], VIEW_ADD_EDIT);
    return map;
  }

  if (roleKey === "hr_manager") {
    grantSubmodules(map, ["dashboards.dashboard", "dashboards.staff", "dashboards.user_activity"], VIEW_ONLY);
    grantModule(map, "human_resource", FULL);
    grantModule(map, "leave", FULL);
    grantSubmodules(map, ["report.staff_attendance", "report.daywise_staff_attendance", "report.staff_leave", "report.message"], VIEW_PRINT_EXP);
    grantSubmodules(map, ["communicate.particular_staff", "communicate.sms_staff_username", "communicate.circular", "communicate.holidays"], VIEW_ADD_EDIT);
    return map;
  }

  if (roleKey === "hr_executive") {
    grantSubmodules(map, ["human_resource.add_staff", "human_resource.manage_staff", "human_resource.staff_attendance"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["leave.apply_staff", "leave.staff_requests", "leave.staff_balance"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["report.staff_attendance", "report.daywise_staff_attendance", "report.staff_leave"], VIEW_ONLY);
    return map;
  }

  if (roleKey === "librarian") {
    grantSubmodules(map, ["dashboards.library"], VIEW_ONLY);
    grantModule(map, "library", CRUD_EXP);
    grantSubmodules(map, ["student_info.current"], VIEW_ONLY);
    grantSubmodules(map, ["human_resource.manage_staff"], VIEW_ONLY);
    grantSubmodules(map, ["report.downloads", "report.house_wise_student"], VIEW_ONLY);
    return map;
  }

  if (roleKey === "transport_manager") {
    grantSubmodules(map, ["dashboards.dashboard", "dashboards.common"], VIEW_ONLY);
    grantModule(map, "transport", FULL);
    grantSubmodules(map, ["student_info.current", "student_info.all_details"], VIEW_ONLY);
    grantSubmodules(map, ["student_fee.overview", "student_fee.search_due"], VIEW_ONLY);
    grantSubmodules(map, ["communicate.group_message", "communicate.particular_student", "communicate.particular_number_sms"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["report.route_student", "report.transport_stoppage_fee", "report.message"], VIEW_PRINT_EXP);
    return map;
  }

  if (roleKey === "transport_incharge") {
    grantSubmodules(map, ["transport.routes", "transport.stoppage", "transport.vehicles", "transport.route_student_sms"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["student_info.current"], VIEW_ONLY);
    grantSubmodules(map, ["report.route_student", "report.transport_stoppage_fee"], VIEW_ONLY);
    return map;
  }

  if (roleKey === "hostel_warden") {
    grantSubmodules(map, ["dashboards.hostel"], VIEW_ONLY);
    grantModule(map, "hostel", CRUD_EXP);
    grantSubmodules(map, ["student_info.current", "student_info.leave_apply", "student_info.leave_records"], ["view", "add", "edit", "approve", "reject"]);
    grantSubmodules(map, ["student_profile.all_entries"], VIEW_ONLY);
    grantSubmodules(map, ["leave.apply_staff", "leave.staff_balance"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["behaviour.quick_log", "behaviour.class_roster", "behaviour.escalation_tickets"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["report.student_leave", "report.student_leave_consumption", "report.house_wise_student"], VIEW_PRINT_EXP);
    return map;
  }

  if (roleKey === "inventory_manager") {
    grantSubmodules(map, ["dashboards.inventory"], VIEW_ONLY);
    grantModule(map, "inventory", FULL);
    grantModule(map, "store_room", FULL);
    grantSubmodules(map, ["accounts.expenses", "accounts.expense_report"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["report.sell_summary", "report.purchase_summary", "report.inventory_stock"], VIEW_PRINT_EXP);
    return map;
  }

  if (roleKey === "store_keeper") {
    grantModule(map, "store_room", CRUD_EXP);
    grantSubmodules(map, ["inventory.add_item", "inventory.item_bundle", "inventory.purchase", "inventory.sell", "inventory.item_receive_sell"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["report.inventory_stock", "report.purchase_summary", "report.sell_summary"], VIEW_ONLY);
    return map;
  }

  if (roleKey === "lab_assistant") {
    grantSubmodules(map, ["inventory.item_category", "inventory.add_item"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["store_room.items", "store_room.current_stock", "store_room.transactions"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["student_info.current"], VIEW_ONLY);
    return map;
  }

  if (roleKey === "it_administrator") {
    grantSubmodules(map, ["dashboards.user_activity", "dashboards.analytics", "dashboards.chat"], VIEW_ONLY);
    grantSubmodules(map, ["access_control.control"], ["view", "add", "edit"]);
    grantModule(map, "import_export", FULL);
    grantModule(map, "website_configuration", FULL);
    grantSubmodules(
      map,
      [
        "master_configuration.app_version",
        "master_configuration.biometric_device",
        "master_configuration.mail_settings",
        "master_configuration.sms_settings",
        "master_configuration.general_settings",
        "master_configuration.school_config",
        "master_configuration.school_shifts",
      ],
      CRUD
    );
    return map;
  }

  if (roleKey === "counsellor") {
    grantSubmodules(map, ["student_info.current", "student_info.remarks", "student_info.performance"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["student_profile.all_entries", "student_profile.pillars", "student_profile.verification"], VIEW_ADD_EDIT);
    grantModule(map, "behaviour", CRUD_EXP);
    grantSubmodules(map, ["school_activity.complaint_books"], VIEW_EDIT);
    grantSubmodules(map, ["communicate.particular_student", "communicate.particular_email"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["report.campus_feed_engagement", "report.student_leave"], VIEW_ONLY);
    return map;
  }

  if (roleKey === "nurse") {
    grantSubmodules(map, ["student_info.current", "student_info.remarks"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["student_profile.all_entries", "student_profile.sports_profile"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["school_activity.complaint_books", "school_activity.gate_pass"], VIEW_ADD_EDIT);
    return map;
  }

  if (roleKey === "parent") {
    grantSubmodules(map, ["student_profile.all_entries"], VIEW_ONLY);
    grantSubmodules(map, ["student_info.attendance"], VIEW_ONLY);
    grantSubmodules(map, ["exam.marks_report", "exam.report_card"], VIEW_ONLY);
    grantSubmodules(map, ["student_fee.overview", "student_fee.fee_payment", "student_fee.search_payment"], ["view", "add", "print"]);
    grantSubmodules(map, ["communicate.homework", "communicate.circular"], VIEW_ONLY);
    return map;
  }

  if (roleKey === "student") {
    grantSubmodules(map, ["dashboards.student"], VIEW_ONLY);
    grantSubmodules(map, ["dashboards.hostel", "dashboards.chat"], VIEW_ONLY);
    grantSubmodules(map, ["academics.student_timetable"], ["view", "print"]);
    grantSubmodules(
      map,
      [
        "communicate.homework",
        "communicate.circular",
        "communicate.holidays",
        "communicate.events",
        "communicate.gallery",
        "communicate.academic_calendar",
        "communicate.birthday",
      ],
      VIEW_ONLY
    );
    grantSubmodules(map, ["communicate.homework"], ["view", "add"]);
    grantSubmodules(map, ["communicate.events"], ["view", "add"]);
    grantSubmodules(map, ["campus_feed.feed"], VIEW_ONLY);
    grantSubmodules(map, ["student_profile.all_entries", "student_profile.sports_profile"], ["view", "print"]);
    grantSubmodules(map, ["student_info.attendance"], ["view", "print"]);
    grantSubmodules(map, ["student_info.leave_apply"], ["view", "add"]);
    grantSubmodules(map, ["student_info.leave_records"], VIEW_ONLY);
    grantSubmodules(map, ["student_fee.overview", "student_fee.search_payment", "student_fee.demand_notice"], ["view", "print"]);
    grantSubmodules(map, ["school_activity.complaint_books"], ["view", "add"]);
    grantSubmodules(map, ["student_bank.wallets", "student_bank.transactions"], VIEW_ONLY);
    grantSubmodules(map, ["behaviour.dashboard", "behaviour.escalation_tickets", "behaviour.my_escalations"], VIEW_ONLY);
    grantSubmodules(
      map,
      ["exam.schedule", "exam.online_exam", "exam.hall_ticket", "exam.marks_report", "exam.report_card"],
      ["view", "print"]
    );
    grantSubmodules(map, ["timetable.view_active"], ["view", "print"]);
    grantSubmodules(map, ["library.book_list"], VIEW_ONLY);
    grantSubmodules(map, ["academic_content.upload_content", "curriculum_planning.resource_library"], ["view", "export"]);
    return map;
  }

  return map;
}

async function ensureGlobalPermissionsCatalog() {
  let order = 0;
  const ops = [];
  for (const mod of RBAC_CATALOG) {
    for (const sub of mod.submodules) {
      order += 1;
      ops.push({
        updateOne: {
          filter: { key: sub.key },
          update: {
            $set: {
              key: sub.key,
              moduleKey: mod.moduleKey,
              moduleLabel: mod.label,
              submoduleKey: sub.key,
              submoduleLabel: sub.label,
              route: sub.route,
              apiPrefixes: mod.apiPrefixes || [],
              order,
              active: true,
            },
          },
          upsert: true,
        },
      });
    }
  }
  if (ops.length > 0) {
    await Permission.bulkWrite(ops, { ordered: false });
  }
}

async function seedSchoolRbac(schoolId, actorId = null, { resetExisting = false } = {}) {
  await ensureGlobalPermissionsCatalog();

  const seededRoles = [];
  for (const roleDef of DEFAULT_28_ROLES) {
    const roleDoc = await Role.findOneAndUpdate(
      { school: schoolId, key: roleDef.key },
      {
        $setOnInsert: {
          school: schoolId,
          key: roleDef.key,
          name: roleDef.name,
          description: roleDef.description,
          category: roleDef.category,
          isSystem: roleDef.isSystem,
          isSuperAdmin: roleDef.isSuperAdmin,
          active: true,
          createdBy: actorId,
        },
      },
      { new: true, upsert: true }
    );
    seededRoles.push(roleDoc);

    const existingCount = await RolePermission.countDocuments({
      school: schoolId,
      role: roleDoc._id,
    });

    if (existingCount === 0 || resetExisting) {
      await resetRolePermissionsToDefault(schoolId, roleDoc);
    }
  }

  return seededRoles;
}

async function resetRolePermissionsToDefault(schoolId, roleDoc) {
  const permMap = buildDefaultPermissionsForRole(roleDoc.key);
  const ops = [];

  for (const mod of RBAC_CATALOG) {
    for (const sub of mod.submodules) {
      const actions = permMap[sub.key] || emptyActions();
      ops.push({
        updateOne: {
          filter: { school: schoolId, role: roleDoc._id, submoduleKey: sub.key },
          update: {
            $set: {
              school: schoolId,
              role: roleDoc._id,
              roleKey: roleDoc.key,
              moduleKey: mod.moduleKey,
              submoduleKey: sub.key,
              actions,
            },
          },
          upsert: true,
        },
      });
    }
  }

  if (ops.length > 0) {
    await RolePermission.bulkWrite(ops, { ordered: false });
  }
}

module.exports = {
  DEFAULT_28_ROLES,
  buildDefaultPermissionsForRole,
  ensureGlobalPermissionsCatalog,
  seedSchoolRbac,
  resetRolePermissionsToDefault,
};
