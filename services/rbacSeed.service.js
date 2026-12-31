const mongoose = require("mongoose");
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
    grantSubmodules(map, ["campus_feed.feed"], CRUD);
    grantModule(map, "student_profile", ["view", "add", "edit", "delete", "approve", "reject", "print"]);
    grantSubmodules(map, ["curriculum_planning.curriculum_maps", "curriculum_planning.resource_library"], CRUD);
    grantSubmodules(map, ["communicate.homework", "communicate.circular", "communicate.events", "communicate.academic_calendar"], VIEW_ADD_EDIT);
    grantSubmodules(
      map,
      [
        "exam.subject_remarks_all",
        "exam.approaches_to_learning",
        "exam.subject_remarks",
        "exam.marks",
        "exam.co_scholastic_marks",
        "exam.bulk_attendance_update",
      ],
      ["view", "add", "edit", "delete", "print"]
    );
    grantSubmodules(map, ["behaviour.quick_log", "behaviour.my_escalations"], VIEW_ADD_EDIT);
    grantSubmodules(map, ["timetable.view_active"], VIEW_ONLY);
    grantSubmodules(
      map,
      [
        "online_classes.course",
        "online_classes.lesson_report",
        "online_classes.live_class",
        "online_classes.live_dashboard",
        "online_classes.my_classrooms",
      ],
      CRUD
    );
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
    grantSubmodules(map, ["dashboards.student"], VIEW_ONLY);
    grantSubmodules(map, ["academics.student_timetable", "timetable.view_active"], ["view", "print"]);
    grantSubmodules(map, ["student_profile.all_entries", "student_profile.annual_profile", "student_profile.school_cv", "student_profile.sports_profile"], VIEW_ONLY);
    grantSubmodules(map, ["student_info.attendance"], VIEW_ONLY);
    grantSubmodules(map, ["exam.marks_report", "exam.report_card", "exam.online_exam", "exam.test_assignment", "exam.schedule"], ["view", "print"]);
    grantSubmodules(map, ["student_fee.overview", "student_fee.fee_payment", "student_fee.search_payment"], ["view", "add", "print"]);
    grantSubmodules(map, ["communicate.homework", "communicate.circular", "communicate.holidays", "communicate.gallery", "communicate.academic_calendar"], VIEW_ONLY);
    grantSubmodules(map, ["communicate.chat_support"], ["view", "add", "edit"]);
    grantSubmodules(map, ["communicate.events"], ["view", "add"]);
    grantSubmodules(map, ["school_activity.complaint_books"], ["view", "add"]);
    grantSubmodules(map, ["student_bank.wallets", "student_bank.transactions"], VIEW_ONLY);
    grantSubmodules(map, ["behaviour.dashboard", "behaviour.escalation_tickets"], VIEW_ONLY);
    grantSubmodules(map, ["academic_content.upload_content", "curriculum_planning.resource_library"], ["view", "export"]);
    return map;
  }

  if (roleKey === "student") {
    grantSubmodules(map, ["dashboards.student"], VIEW_ONLY);
    grantSubmodules(map, ["academics.student_timetable"], ["view", "print"]);
    grantSubmodules(
      map,
      [
        "communicate.circular",
        "communicate.holidays",
        "communicate.gallery",
        "communicate.academic_calendar",
        "communicate.birthday",
      ],
      VIEW_ONLY
    );
    grantSubmodules(map, ["communicate.homework"], ["view", "add"]);
    grantSubmodules(map, ["communicate.events"], ["view", "add"]);
    grantSubmodules(map, ["communicate.chat_support"], ["view", "add", "edit"]);
    grantSubmodules(map, ["campus_feed.feed"], VIEW_ONLY);
    grantSubmodules(map, ["student_profile.all_entries"], ["view", "add", "edit", "delete", "print"]);
    grantSubmodules(map, ["student_profile.annual_profile", "student_profile.school_cv", "student_profile.sports_profile"], ["view", "print"]);
    grantSubmodules(map, ["student_info.attendance"], ["view", "print"]);
    grantSubmodules(map, ["student_info.leave_apply"], ["view", "add"]);
    grantSubmodules(map, ["student_fee.overview"], ["view", "print"]);
    grantSubmodules(map, ["school_activity.complaint_books"], ["view", "add"]);
    grantSubmodules(map, ["student_bank.wallets"], VIEW_ONLY);
    grantSubmodules(map, ["behaviour.dashboard", "behaviour.escalation_tickets"], VIEW_ONLY);
    grantSubmodules(
      map,
      ["exam.schedule", "exam.online_exam", "exam.report_card"],
      ["view", "print"]
    );
    grantSubmodules(map, ["timetable.view_active"], ["view", "print"]);
    grantSubmodules(map, ["curriculum_planning.resource_library"], ["view", "export"]);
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

async function syncTeacherAcademicsAndCurriculumPermissions() {
  const migrationsCol = mongoose.connection.collection("_migrations");
  const migrationKeyV1 = "teacher_remove_academics_add_curriculum_maps_v1";
  const migrationKeyV2 = "teacher_add_curriculum_resource_library_v1";
  const migrationKeyV3 = "teacher_online_classes_crud_v1";
  const migrationKeyV4 = "teacher_online_lesson_report_crud_v1";
  const migrationKeyV5 = "teacher_online_live_dashboard_v1";
  const migrationKeyV6 = "teacher_campus_feed_crud_v1";
  const migrationKeyV7 = "teacher_replace_student_info_with_student_profile_v1";
  const migrationKeyV8 = "teacher_exam_six_modules_v1";
  const migrationKeyV9 = "teacher_restore_academics_and_student_info_v1";
  const migrationKeyV10 = "student_parent_remove_hostel_chat_dashboards_v1";
  const migrationKeyV11 = "student_my_entries_crud_v1";
  const migrationKeyV12 = "student_remove_demand_notice_and_search_payment_v1";
  const migrationKeyV13 = "student_annual_profile_v1";
  const migrationKeyV14 = "student_my_cv_v1";
  const migrationKeyV15 = "student_sports_report_card_v1";
  const migrationKeyV16 = "student_parent_notifications_circulars_v1";
  const migrationKeyV17 = "student_parent_chat_support_v1";
  const migrationKeyV18 = "student_parent_school_events_v1";
  const migrationKeyV19 = "student_parent_holiday_calendar_v1";
  const migrationKeyV20 = "student_parent_school_gallery_v1";
  const migrationKeyV21 = "student_parent_complaints_v1";
  const migrationKeyV22 = "student_parent_my_wallet_v1";
  const migrationKeyV23 = "student_parent_behaviour_dashboard_v1";
  const migrationKeyV24 = "student_parent_behaviour_tickets_v1";
  const migrationKeyV25 = "student_parent_academic_calendar_v1";
  const migrationKeyV26 = "student_parent_exam_results_v1";
  const migrationKeyV27 = "student_parent_homework_v1";
  const migrationKeyV28 = "student_parent_class_timetable_v1";
  const migrationKeyV29 = "student_parent_my_tests_v1";
  const migrationKeyV30 = "student_parent_exam_schedule_v1";
  const migrationKeyV31 = "student_parent_syllabus_v1";
  const migrationKeyV32 = "student_remove_extra_sidebar_items_v1";

  const [existingV1, existingV2, existingV3, existingV4, existingV5, existingV6, existingV7, existingV8, existingV9, existingV10, existingV11, existingV12, existingV13, existingV14, existingV15, existingV16, existingV17, existingV18, existingV19, existingV20, existingV21, existingV22, existingV23, existingV24, existingV25, existingV26, existingV27, existingV28, existingV29, existingV30, existingV31, existingV32] = await Promise.all([
    migrationsCol.findOne({ key: migrationKeyV1 }),
    migrationsCol.findOne({ key: migrationKeyV2 }),
    migrationsCol.findOne({ key: migrationKeyV3 }),
    migrationsCol.findOne({ key: migrationKeyV4 }),
    migrationsCol.findOne({ key: migrationKeyV5 }),
    migrationsCol.findOne({ key: migrationKeyV6 }),
    migrationsCol.findOne({ key: migrationKeyV7 }),
    migrationsCol.findOne({ key: migrationKeyV8 }),
    migrationsCol.findOne({ key: migrationKeyV9 }),
    migrationsCol.findOne({ key: migrationKeyV10 }),
    migrationsCol.findOne({ key: migrationKeyV11 }),
    migrationsCol.findOne({ key: migrationKeyV12 }),
    migrationsCol.findOne({ key: migrationKeyV13 }),
    migrationsCol.findOne({ key: migrationKeyV14 }),
    migrationsCol.findOne({ key: migrationKeyV15 }),
    migrationsCol.findOne({ key: migrationKeyV16 }),
    migrationsCol.findOne({ key: migrationKeyV17 }),
    migrationsCol.findOne({ key: migrationKeyV18 }),
    migrationsCol.findOne({ key: migrationKeyV19 }),
    migrationsCol.findOne({ key: migrationKeyV20 }),
    migrationsCol.findOne({ key: migrationKeyV21 }),
    migrationsCol.findOne({ key: migrationKeyV22 }),
    migrationsCol.findOne({ key: migrationKeyV23 }),
    migrationsCol.findOne({ key: migrationKeyV24 }),
    migrationsCol.findOne({ key: migrationKeyV25 }),
    migrationsCol.findOne({ key: migrationKeyV26 }),
    migrationsCol.findOne({ key: migrationKeyV27 }),
    migrationsCol.findOne({ key: migrationKeyV28 }),
    migrationsCol.findOne({ key: migrationKeyV29 }),
    migrationsCol.findOne({ key: migrationKeyV30 }),
    migrationsCol.findOne({ key: migrationKeyV31 }),
    migrationsCol.findOne({ key: migrationKeyV32 }),
  ]);

  if (existingV1 && existingV2 && existingV3 && existingV4 && existingV5 && existingV6 && existingV7 && existingV8 && existingV9 && existingV10 && existingV11 && existingV12 && existingV13 && existingV14 && existingV15 && existingV16 && existingV17 && existingV18 && existingV19 && existingV20 && existingV21 && existingV22 && existingV23 && existingV24 && existingV25 && existingV26 && existingV27 && existingV28 && existingV29 && existingV30 && existingV31 && existingV32) {
    return { skipped: true };
  }

  const teacherRoles = await Role.find({
    key: { $in: ["teacher", "subject_teacher", "teacheer"] },
  }).lean();

  if (!existingV1) {
    if (teacherRoles.length > 0) {
      const roleIds = teacherRoles.map((r) => r._id);
      await RolePermission.updateMany(
        { role: { $in: roleIds }, moduleKey: "academics" },
        { $set: { actions: emptyActions() } }
      );

      const ops = teacherRoles.map((roleDoc) => ({
        updateOne: {
          filter: {
            school: roleDoc.school,
            role: roleDoc._id,
            submoduleKey: "curriculum_planning.curriculum_maps",
          },
          update: {
            $set: {
              school: roleDoc.school,
              role: roleDoc._id,
              roleKey: roleDoc.key,
              moduleKey: "curriculum_planning",
              submoduleKey: "curriculum_planning.curriculum_maps",
              actions: makeActions(CRUD),
            },
          },
          upsert: true,
        },
      }));

      await RolePermission.bulkWrite(ops, { ordered: false });
    }
    await migrationsCol.insertOne({ key: migrationKeyV1, appliedAt: new Date() });
  }

  if (!existingV2) {
    if (teacherRoles.length > 0) {
      const ops = teacherRoles.map((roleDoc) => ({
        updateOne: {
          filter: {
            school: roleDoc.school,
            role: roleDoc._id,
            submoduleKey: "curriculum_planning.resource_library",
          },
          update: {
            $set: {
              school: roleDoc.school,
              role: roleDoc._id,
              roleKey: roleDoc.key,
              moduleKey: "curriculum_planning",
              submoduleKey: "curriculum_planning.resource_library",
              actions: makeActions(CRUD),
            },
          },
          upsert: true,
        },
      }));

      await RolePermission.bulkWrite(ops, { ordered: false });
    }
    await migrationsCol.insertOne({ key: migrationKeyV2, appliedAt: new Date() });
  }

  if (!existingV3) {
    if (teacherRoles.length > 0) {
      const onlineSubs = [
        "online_classes.course",
        "online_classes.live_class",
        "online_classes.my_classrooms",
      ];
      const ops = [];
      for (const roleDoc of teacherRoles) {
        for (const subKey of onlineSubs) {
          ops.push({
            updateOne: {
              filter: {
                school: roleDoc.school,
                role: roleDoc._id,
                submoduleKey: subKey,
              },
              update: {
                $set: {
                  school: roleDoc.school,
                  role: roleDoc._id,
                  roleKey: roleDoc.key,
                  moduleKey: "online_classes",
                  submoduleKey: subKey,
                  actions: makeActions(CRUD),
                },
              },
              upsert: true,
            },
          });
        }
      }
      await RolePermission.bulkWrite(ops, { ordered: false });
    }
    await migrationsCol.insertOne({ key: migrationKeyV3, appliedAt: new Date() });
  }

  if (!existingV4) {
    if (teacherRoles.length > 0) {
      const ops = teacherRoles.map((roleDoc) => ({
        updateOne: {
          filter: {
            school: roleDoc.school,
            role: roleDoc._id,
            submoduleKey: "online_classes.lesson_report",
          },
          update: {
            $set: {
              school: roleDoc.school,
              role: roleDoc._id,
              roleKey: roleDoc.key,
              moduleKey: "online_classes",
              submoduleKey: "online_classes.lesson_report",
              actions: makeActions(CRUD),
            },
          },
          upsert: true,
        },
      }));
      await RolePermission.bulkWrite(ops, { ordered: false });
    }
    await migrationsCol.insertOne({ key: migrationKeyV4, appliedAt: new Date() });
  }

  if (!existingV5) {
    if (teacherRoles.length > 0) {
      const ops = teacherRoles.map((roleDoc) => ({
        updateOne: {
          filter: {
            school: roleDoc.school,
            role: roleDoc._id,
            submoduleKey: "online_classes.live_dashboard",
          },
          update: {
            $set: {
              school: roleDoc.school,
              role: roleDoc._id,
              roleKey: roleDoc.key,
              moduleKey: "online_classes",
              submoduleKey: "online_classes.live_dashboard",
              actions: makeActions(CRUD),
            },
          },
          upsert: true,
        },
      }));
      await RolePermission.bulkWrite(ops, { ordered: false });
    }
    await migrationsCol.insertOne({ key: migrationKeyV5, appliedAt: new Date() });
  }

  if (!existingV6) {
    if (teacherRoles.length > 0) {
      const ops = teacherRoles.map((roleDoc) => ({
        updateOne: {
          filter: {
            school: roleDoc.school,
            role: roleDoc._id,
            submoduleKey: "campus_feed.feed",
          },
          update: {
            $set: {
              school: roleDoc.school,
              role: roleDoc._id,
              roleKey: roleDoc.key,
              moduleKey: "campus_feed",
              submoduleKey: "campus_feed.feed",
              actions: makeActions(CRUD),
            },
          },
          upsert: true,
        },
      }));
      await RolePermission.bulkWrite(ops, { ordered: false });
    }
    await migrationsCol.insertOne({ key: migrationKeyV6, appliedAt: new Date() });
  }

  if (!existingV7) {
    if (teacherRoles.length > 0) {
      const roleIds = teacherRoles.map((r) => r._id);
      await RolePermission.updateMany(
        { role: { $in: roleIds }, moduleKey: "student_info" },
        { $set: { actions: emptyActions() } }
      );

      const profileSubs = [
        "student_profile.pillars",
        "student_profile.event_types",
        "student_profile.event_master",
        "student_profile.all_entries",
        "student_profile.verification",
        "student_profile.sports_profile",
        "student_profile.sports_setup",
      ];
      const profileActions = makeActions(["view", "add", "edit", "delete", "approve", "reject", "print"]);
      const ops = [];
      for (const roleDoc of teacherRoles) {
        for (const subKey of profileSubs) {
          ops.push({
            updateOne: {
              filter: {
                school: roleDoc.school,
                role: roleDoc._id,
                submoduleKey: subKey,
              },
              update: {
                $set: {
                  school: roleDoc.school,
                  role: roleDoc._id,
                  roleKey: roleDoc.key,
                  moduleKey: "student_profile",
                  submoduleKey: subKey,
                  actions: profileActions,
                },
              },
              upsert: true,
            },
          });
        }
      }
      await RolePermission.bulkWrite(ops, { ordered: false });
    }
    await migrationsCol.insertOne({ key: migrationKeyV7, appliedAt: new Date() });
  }

  if (!existingV8) {
    await ensureGlobalPermissionsCatalog();
    const teacherExamSubs = [
      "exam.subject_remarks_all",
      "exam.approaches_to_learning",
      "exam.subject_remarks",
      "exam.marks",
      "exam.co_scholastic_marks",
      "exam.bulk_attendance_update",
    ];
    const teacherExamActions = makeActions(["view", "add", "edit", "delete", "print"]);
    const ops = [];

    if (teacherRoles.length > 0) {
      const roleIds = teacherRoles.map((r) => r._id);
      await RolePermission.updateMany(
        { role: { $in: roleIds }, moduleKey: "exam" },
        { $set: { actions: emptyActions() } }
      );

      for (const roleDoc of teacherRoles) {
        for (const subKey of teacherExamSubs) {
          ops.push({
            updateOne: {
              filter: {
                school: roleDoc.school,
                role: roleDoc._id,
                submoduleKey: subKey,
              },
              update: {
                $set: {
                  school: roleDoc.school,
                  role: roleDoc._id,
                  roleKey: roleDoc.key,
                  moduleKey: "exam",
                  submoduleKey: subKey,
                  actions: teacherExamActions,
                },
              },
              upsert: true,
            },
          });
        }
      }
    }

    const leadershipRoles = await Role.find({
      key: { $in: ["principal", "vice_principal", "academic_coordinator", "exam_controller"] },
    }).lean();
    for (const roleDoc of leadershipRoles) {
      ops.push({
        updateOne: {
          filter: {
            school: roleDoc.school,
            role: roleDoc._id,
            submoduleKey: "exam.approaches_to_learning",
          },
          update: {
            $set: {
              school: roleDoc.school,
              role: roleDoc._id,
              roleKey: roleDoc.key,
              moduleKey: "exam",
              submoduleKey: "exam.approaches_to_learning",
              actions: teacherExamActions,
            },
          },
          upsert: true,
        },
      });
    }

    if (ops.length > 0) {
      await RolePermission.bulkWrite(ops, { ordered: false });
    }
    await migrationsCol.insertOne({ key: migrationKeyV8, appliedAt: new Date() });
  }

  if (!existingV9) {
    if (teacherRoles.length > 0) {
      const restores = [
        { moduleKey: "academics", submoduleKey: "academics.subject", actions: makeActions(VIEW_ONLY) },
        { moduleKey: "academics", submoduleKey: "academics.student_timetable", actions: makeActions(VIEW_ONLY) },
        { moduleKey: "academics", submoduleKey: "academics.teachers_timetable", actions: makeActions(VIEW_ONLY) },
        { moduleKey: "student_info", submoduleKey: "student_info.current", actions: makeActions(VIEW_ONLY) },
        { moduleKey: "student_info", submoduleKey: "student_info.remarks", actions: makeActions(VIEW_ONLY) },
        { moduleKey: "student_info", submoduleKey: "student_info.performance", actions: makeActions(VIEW_ONLY) },
        { moduleKey: "student_info", submoduleKey: "student_info.attendance", actions: makeActions(VIEW_ADD_EDIT) },
      ];
      const ops = [];
      for (const roleDoc of teacherRoles) {
        for (const item of restores) {
          ops.push({
            updateOne: {
              filter: {
                school: roleDoc.school,
                role: roleDoc._id,
                submoduleKey: item.submoduleKey,
              },
              update: {
                $set: {
                  school: roleDoc.school,
                  role: roleDoc._id,
                  roleKey: roleDoc.key,
                  moduleKey: item.moduleKey,
                  submoduleKey: item.submoduleKey,
                  actions: item.actions,
                },
              },
              upsert: true,
            },
          });
        }
      }
      await RolePermission.bulkWrite(ops, { ordered: false });
    }
    await migrationsCol.insertOne({ key: migrationKeyV9, appliedAt: new Date() });
  }

  if (!existingV10) {
    const studentParentRoles = await Role.find({
      key: { $in: ["student", "parent"] },
    }).lean();

    if (studentParentRoles.length > 0) {
      const spRoleIds = studentParentRoles.map((r) => r._id);
      await RolePermission.updateMany(
        { role: { $in: spRoleIds }, submoduleKey: { $in: ["dashboards.hostel", "dashboards.chat"] } },
        { $set: { actions: emptyActions() } }
      );

      const ops = [];
      for (const roleDoc of studentParentRoles) {
        ops.push({
          updateOne: {
            filter: {
              school: roleDoc.school,
              role: roleDoc._id,
              submoduleKey: "dashboards.student",
            },
            update: {
              $set: {
                school: roleDoc.school,
                role: roleDoc._id,
                roleKey: roleDoc.key,
                moduleKey: "dashboards",
                submoduleKey: "dashboards.student",
                actions: makeActions(VIEW_ONLY),
              },
            },
            upsert: true,
          },
        });

        if (roleDoc.key === "student") {
          const studentDashboardGrants = [
            { moduleKey: "exam", submoduleKey: "exam.report_card", actions: makeActions(["view", "print"]) },
            { moduleKey: "exam", submoduleKey: "exam.marks_report", actions: makeActions(["view", "print"]) },
            { moduleKey: "exam", submoduleKey: "exam.online_exam", actions: makeActions(["view", "print"]) },
            { moduleKey: "exam", submoduleKey: "exam.schedule", actions: makeActions(["view", "print"]) },
            { moduleKey: "communicate", submoduleKey: "communicate.homework", actions: makeActions(["view", "add"]) },
            { moduleKey: "communicate", submoduleKey: "communicate.events", actions: makeActions(["view", "add"]) },
            { moduleKey: "communicate", submoduleKey: "communicate.holidays", actions: makeActions(VIEW_ONLY) },
            { moduleKey: "communicate", submoduleKey: "communicate.circular", actions: makeActions(VIEW_ONLY) },
            { moduleKey: "student_info", submoduleKey: "student_info.attendance", actions: makeActions(["view", "print"]) },
            { moduleKey: "student_info", submoduleKey: "student_info.leave_apply", actions: makeActions(["view", "add"]) },
            { moduleKey: "student_info", submoduleKey: "student_info.leave_records", actions: makeActions(VIEW_ONLY) },
            { moduleKey: "academics", submoduleKey: "academics.student_timetable", actions: makeActions(["view", "print"]) },
            { moduleKey: "timetable", submoduleKey: "timetable.view_active", actions: makeActions(["view", "print"]) },
            { moduleKey: "student_fee", submoduleKey: "student_fee.overview", actions: makeActions(["view", "print"]) },
            { moduleKey: "curriculum_planning", submoduleKey: "curriculum_planning.resource_library", actions: makeActions(["view", "export"]) },
          ];
          for (const item of studentDashboardGrants) {
            ops.push({
              updateOne: {
                filter: {
                  school: roleDoc.school,
                  role: roleDoc._id,
                  submoduleKey: item.submoduleKey,
                },
                update: {
                  $set: {
                    school: roleDoc.school,
                    role: roleDoc._id,
                    roleKey: roleDoc.key,
                    moduleKey: item.moduleKey,
                    submoduleKey: item.submoduleKey,
                    actions: item.actions,
                  },
                },
                upsert: true,
              },
            });
          }
        }
      }

      if (ops.length > 0) {
        await RolePermission.bulkWrite(ops, { ordered: false });
      }
    }
    await migrationsCol.insertOne({ key: migrationKeyV10, appliedAt: new Date() });
  }

  if (!existingV11) {
    const studentRoles = await Role.find({ key: "student" }).lean();
    if (studentRoles.length > 0) {
      const ops = studentRoles.map((roleDoc) => ({
        updateOne: {
          filter: {
            school: roleDoc.school,
            role: roleDoc._id,
            submoduleKey: "student_profile.all_entries",
          },
          update: {
            $set: {
              school: roleDoc.school,
              role: roleDoc._id,
              roleKey: roleDoc.key,
              moduleKey: "student_profile",
              submoduleKey: "student_profile.all_entries",
              actions: makeActions(["view", "add", "edit", "delete", "print"]),
            },
          },
          upsert: true,
        },
      }));
      await RolePermission.bulkWrite(ops, { ordered: false });
    }
    await migrationsCol.insertOne({ key: migrationKeyV11, appliedAt: new Date() });
  }

  if (!existingV12) {
    const studentRoles = await Role.find({ key: "student" }).lean();
    if (studentRoles.length > 0) {
      const studentRoleIds = studentRoles.map((r) => r._id);
      await RolePermission.updateMany(
        {
          role: { $in: studentRoleIds },
          submoduleKey: { $in: ["student_fee.demand_notice", "student_fee.search_payment"] },
        },
        { $set: { actions: emptyActions() } }
      );
    }
    await migrationsCol.insertOne({ key: migrationKeyV12, appliedAt: new Date() });
  }

  if (!existingV13) {
    await ensureGlobalPermissionsCatalog();
    const [spRoles, tRoles] = await Promise.all([
      Role.find({ key: { $in: ["student", "parent"] } }).lean(),
      Role.find({ key: { $in: ["teacher", "subject_teacher", "teacheer"] } }).lean(),
    ]);
    const ops = [];
    for (const roleDoc of spRoles) {
      ops.push({
        updateOne: {
          filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey: "student_profile.annual_profile" },
          update: {
            $set: {
              school: roleDoc.school,
              role: roleDoc._id,
              roleKey: roleDoc.key,
              moduleKey: "student_profile",
              submoduleKey: "student_profile.annual_profile",
              actions: makeActions(["view", "print"]),
            },
          },
          upsert: true,
        },
      });
    }
    for (const roleDoc of tRoles) {
      ops.push({
        updateOne: {
          filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey: "student_profile.annual_profile" },
          update: {
            $set: {
              school: roleDoc.school,
              role: roleDoc._id,
              roleKey: roleDoc.key,
              moduleKey: "student_profile",
              submoduleKey: "student_profile.annual_profile",
              actions: makeActions(["view", "add", "edit", "delete", "approve", "reject", "print"]),
            },
          },
          upsert: true,
        },
      });
    }
    if (ops.length > 0) await RolePermission.bulkWrite(ops, { ordered: false });
    await migrationsCol.insertOne({ key: migrationKeyV13, appliedAt: new Date() });
  }

  if (!existingV14) {
    await ensureGlobalPermissionsCatalog();
    const [spRoles, tRoles] = await Promise.all([
      Role.find({ key: { $in: ["student", "parent"] } }).lean(),
      Role.find({ key: { $in: ["teacher", "subject_teacher", "teacheer"] } }).lean(),
    ]);
    const ops = [];
    for (const roleDoc of spRoles) {
      ops.push({
        updateOne: {
          filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey: "student_profile.school_cv" },
          update: {
            $set: {
              school: roleDoc.school,
              role: roleDoc._id,
              roleKey: roleDoc.key,
              moduleKey: "student_profile",
              submoduleKey: "student_profile.school_cv",
              actions: makeActions(["view", "print"]),
            },
          },
          upsert: true,
        },
      });
    }
    for (const roleDoc of tRoles) {
      ops.push({
        updateOne: {
          filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey: "student_profile.school_cv" },
          update: {
            $set: {
              school: roleDoc.school,
              role: roleDoc._id,
              roleKey: roleDoc.key,
              moduleKey: "student_profile",
              submoduleKey: "student_profile.school_cv",
              actions: makeActions(["view", "add", "edit", "delete", "approve", "reject", "print"]),
            },
          },
          upsert: true,
        },
      });
    }
    if (ops.length > 0) await RolePermission.bulkWrite(ops, { ordered: false });
    await migrationsCol.insertOne({ key: migrationKeyV14, appliedAt: new Date() });
  }

  if (!existingV15) {
    await ensureGlobalPermissionsCatalog();
    const spRoles = await Role.find({ key: { $in: ["student", "parent"] } }).lean();
    const ops = spRoles.map((roleDoc) => ({
      updateOne: {
        filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey: "student_profile.sports_profile" },
        update: {
          $set: {
            school: roleDoc.school,
            role: roleDoc._id,
            roleKey: roleDoc.key,
            moduleKey: "student_profile",
            submoduleKey: "student_profile.sports_profile",
            actions: makeActions(["view", "print"]),
          },
        },
        upsert: true,
      },
    }));
    if (ops.length > 0) await RolePermission.bulkWrite(ops, { ordered: false });
    await migrationsCol.insertOne({ key: migrationKeyV15, appliedAt: new Date() });
  }

  if (!existingV16) {
    const spRoles = await Role.find({ key: { $in: ["student", "parent"] } }).lean();
    const ops = spRoles.map((roleDoc) => ({
      updateOne: {
        filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey: "communicate.circular" },
        update: {
          $set: {
            school: roleDoc.school,
            role: roleDoc._id,
            roleKey: roleDoc.key,
            moduleKey: "communicate",
            submoduleKey: "communicate.circular",
            actions: makeActions(VIEW_ONLY),
          },
        },
        upsert: true,
      },
    }));
    if (ops.length > 0) await RolePermission.bulkWrite(ops, { ordered: false });
    await migrationsCol.insertOne({ key: migrationKeyV16, appliedAt: new Date() });
  }

  if (!existingV17) {
    await ensureGlobalPermissionsCatalog();
    const spRoles = await Role.find({ key: { $in: ["student", "parent"] } }).lean();
    const ops = spRoles.map((roleDoc) => ({
      updateOne: {
        filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey: "communicate.chat_support" },
        update: {
          $set: {
            school: roleDoc.school,
            role: roleDoc._id,
            roleKey: roleDoc.key,
            moduleKey: "communicate",
            submoduleKey: "communicate.chat_support",
            actions: makeActions(["view", "add", "edit"]),
          },
        },
        upsert: true,
      },
    }));
    if (ops.length > 0) await RolePermission.bulkWrite(ops, { ordered: false });
    await migrationsCol.insertOne({ key: migrationKeyV17, appliedAt: new Date() });
  }

  if (!existingV18) {
    const spRoles = await Role.find({ key: { $in: ["student", "parent"] } }).lean();
    const ops = spRoles.map((roleDoc) => ({
      updateOne: {
        filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey: "communicate.events" },
        update: {
          $set: {
            school: roleDoc.school,
            role: roleDoc._id,
            roleKey: roleDoc.key,
            moduleKey: "communicate",
            submoduleKey: "communicate.events",
            actions: makeActions(["view", "add"]),
          },
        },
        upsert: true,
      },
    }));
    if (ops.length > 0) await RolePermission.bulkWrite(ops, { ordered: false });
    await migrationsCol.insertOne({ key: migrationKeyV18, appliedAt: new Date() });
  }

  if (!existingV19) {
    const spRoles = await Role.find({ key: { $in: ["student", "parent"] } }).lean();
    const ops = spRoles.map((roleDoc) => ({
      updateOne: {
        filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey: "communicate.holidays" },
        update: {
          $set: {
            school: roleDoc.school,
            role: roleDoc._id,
            roleKey: roleDoc.key,
            moduleKey: "communicate",
            submoduleKey: "communicate.holidays",
            actions: makeActions(VIEW_ONLY),
          },
        },
        upsert: true,
      },
    }));
    if (ops.length > 0) await RolePermission.bulkWrite(ops, { ordered: false });
    await migrationsCol.insertOne({ key: migrationKeyV19, appliedAt: new Date() });
  }

  if (!existingV20) {
    const spRoles = await Role.find({ key: { $in: ["student", "parent"] } }).lean();
    const ops = spRoles.map((roleDoc) => ({
      updateOne: {
        filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey: "communicate.gallery" },
        update: {
          $set: {
            school: roleDoc.school,
            role: roleDoc._id,
            roleKey: roleDoc.key,
            moduleKey: "communicate",
            submoduleKey: "communicate.gallery",
            actions: makeActions(VIEW_ONLY),
          },
        },
        upsert: true,
      },
    }));
    if (ops.length > 0) await RolePermission.bulkWrite(ops, { ordered: false });
    await migrationsCol.insertOne({ key: migrationKeyV20, appliedAt: new Date() });
  }

  if (!existingV21) {
    const spRoles = await Role.find({ key: { $in: ["student", "parent"] } }).lean();
    const ops = spRoles.map((roleDoc) => ({
      updateOne: {
        filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey: "school_activity.complaint_books" },
        update: {
          $set: {
            school: roleDoc.school,
            role: roleDoc._id,
            roleKey: roleDoc.key,
            moduleKey: "school_activity",
            submoduleKey: "school_activity.complaint_books",
            actions: makeActions(["view", "add"]),
          },
        },
        upsert: true,
      },
    }));
    if (ops.length > 0) await RolePermission.bulkWrite(ops, { ordered: false });
    await migrationsCol.insertOne({ key: migrationKeyV21, appliedAt: new Date() });
  }

  if (!existingV22) {
    const spRoles = await Role.find({ key: { $in: ["student", "parent"] } }).lean();
    const ops = [];
    for (const roleDoc of spRoles) {
      for (const subKey of ["student_bank.wallets", "student_bank.transactions"]) {
        ops.push({
          updateOne: {
            filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey: subKey },
            update: {
              $set: {
                school: roleDoc.school,
                role: roleDoc._id,
                roleKey: roleDoc.key,
                moduleKey: "student_bank",
                submoduleKey: subKey,
                actions: makeActions(VIEW_ONLY),
              },
            },
            upsert: true,
          },
        });
      }
    }
    if (ops.length > 0) await RolePermission.bulkWrite(ops, { ordered: false });
    await migrationsCol.insertOne({ key: migrationKeyV22, appliedAt: new Date() });
  }

  if (!existingV23) {
    const spRoles = await Role.find({ key: { $in: ["student", "parent"] } }).lean();
    const ops = spRoles.map((roleDoc) => ({
      updateOne: {
        filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey: "behaviour.dashboard" },
        update: {
          $set: {
            school: roleDoc.school,
            role: roleDoc._id,
            roleKey: roleDoc.key,
            moduleKey: "behaviour",
            submoduleKey: "behaviour.dashboard",
            actions: makeActions(VIEW_ONLY),
          },
        },
        upsert: true,
      },
    }));
    if (ops.length > 0) await RolePermission.bulkWrite(ops, { ordered: false });
    await migrationsCol.insertOne({ key: migrationKeyV23, appliedAt: new Date() });
  }

  if (!existingV24) {
    const spRoles = await Role.find({ key: { $in: ["student", "parent"] } }).lean();
    const ops = spRoles.map((roleDoc) => ({
      updateOne: {
        filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey: "behaviour.escalation_tickets" },
        update: {
          $set: {
            school: roleDoc.school,
            role: roleDoc._id,
            roleKey: roleDoc.key,
            moduleKey: "behaviour",
            submoduleKey: "behaviour.escalation_tickets",
            actions: makeActions(VIEW_ONLY),
          },
        },
        upsert: true,
      },
    }));
    if (ops.length > 0) await RolePermission.bulkWrite(ops, { ordered: false });
    await migrationsCol.insertOne({ key: migrationKeyV24, appliedAt: new Date() });
  }

  if (!existingV25) {
    const spRoles = await Role.find({ key: { $in: ["student", "parent"] } }).lean();
    const ops = spRoles.map((roleDoc) => ({
      updateOne: {
        filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey: "communicate.academic_calendar" },
        update: {
          $set: {
            school: roleDoc.school,
            role: roleDoc._id,
            roleKey: roleDoc.key,
            moduleKey: "communicate",
            submoduleKey: "communicate.academic_calendar",
            actions: makeActions(VIEW_ONLY),
          },
        },
        upsert: true,
      },
    }));
    if (ops.length > 0) await RolePermission.bulkWrite(ops, { ordered: false });
    await migrationsCol.insertOne({ key: migrationKeyV25, appliedAt: new Date() });
  }

  if (!existingV26) {
    const spRoles = await Role.find({ key: { $in: ["student", "parent"] } }).lean();
    const ops = [];
    for (const roleDoc of spRoles) {
      for (const submoduleKey of ["exam.report_card", "exam.marks_report"]) {
        ops.push({
          updateOne: {
            filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey },
            update: {
              $set: {
                school: roleDoc.school,
                role: roleDoc._id,
                roleKey: roleDoc.key,
                moduleKey: "exam",
                submoduleKey,
                actions: makeActions(["view", "print"]),
              },
            },
            upsert: true,
          },
        });
      }
    }
    if (ops.length > 0) await RolePermission.bulkWrite(ops, { ordered: false });
    await migrationsCol.insertOne({ key: migrationKeyV26, appliedAt: new Date() });
  }

  if (!existingV27) {
    const spRoles = await Role.find({ key: { $in: ["student", "parent"] } }).lean();
    const ops = spRoles.map((roleDoc) => ({
      updateOne: {
        filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey: "communicate.homework" },
        update: {
          $set: {
            school: roleDoc.school,
            role: roleDoc._id,
            roleKey: roleDoc.key,
            moduleKey: "communicate",
            submoduleKey: "communicate.homework",
            actions: makeActions(["view", "add"]),
          },
        },
        upsert: true,
      },
    }));
    if (ops.length > 0) await RolePermission.bulkWrite(ops, { ordered: false });
    await migrationsCol.insertOne({ key: migrationKeyV27, appliedAt: new Date() });
  }

  if (!existingV28) {
    const spRoles = await Role.find({ key: { $in: ["student", "parent"] } }).lean();
    const ops = [];
    for (const roleDoc of spRoles) {
      for (const item of [
        { moduleKey: "academics", submoduleKey: "academics.student_timetable" },
        { moduleKey: "timetable", submoduleKey: "timetable.view_active" },
      ]) {
        ops.push({
          updateOne: {
            filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey: item.submoduleKey },
            update: {
              $set: {
                school: roleDoc.school,
                role: roleDoc._id,
                roleKey: roleDoc.key,
                moduleKey: item.moduleKey,
                submoduleKey: item.submoduleKey,
                actions: makeActions(["view", "print"]),
              },
            },
            upsert: true,
          },
        });
      }
    }
    if (ops.length > 0) await RolePermission.bulkWrite(ops, { ordered: false });
    await migrationsCol.insertOne({ key: migrationKeyV28, appliedAt: new Date() });
  }

  if (!existingV29) {
    const spRoles = await Role.find({ key: { $in: ["student", "parent"] } }).lean();
    const ops = [];
    for (const roleDoc of spRoles) {
      for (const submoduleKey of ["exam.online_exam", "exam.test_assignment"]) {
        ops.push({
          updateOne: {
            filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey },
            update: {
              $set: {
                school: roleDoc.school,
                role: roleDoc._id,
                roleKey: roleDoc.key,
                moduleKey: "exam",
                submoduleKey,
                actions: makeActions(["view", "print"]),
              },
            },
            upsert: true,
          },
        });
      }
    }
    if (ops.length > 0) await RolePermission.bulkWrite(ops, { ordered: false });
    await migrationsCol.insertOne({ key: migrationKeyV29, appliedAt: new Date() });
  }

  if (!existingV30) {
    const spRoles = await Role.find({ key: { $in: ["student", "parent"] } }).lean();
    const ops = spRoles.map((roleDoc) => ({
      updateOne: {
        filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey: "exam.schedule" },
        update: {
          $set: {
            school: roleDoc.school,
            role: roleDoc._id,
            roleKey: roleDoc.key,
            moduleKey: "exam",
            submoduleKey: "exam.schedule",
            actions: makeActions(["view", "print"]),
          },
        },
        upsert: true,
      },
    }));
    if (ops.length > 0) await RolePermission.bulkWrite(ops, { ordered: false });
    await migrationsCol.insertOne({ key: migrationKeyV30, appliedAt: new Date() });
  }

  if (!existingV31) {
    const spRoles = await Role.find({ key: { $in: ["student", "parent"] } }).lean();
    const ops = [];
    for (const roleDoc of spRoles) {
      for (const item of [
        { moduleKey: "academic_content", submoduleKey: "academic_content.upload_content" },
        { moduleKey: "curriculum_planning", submoduleKey: "curriculum_planning.resource_library" },
      ]) {
        ops.push({
          updateOne: {
            filter: { school: roleDoc.school, role: roleDoc._id, submoduleKey: item.submoduleKey },
            update: {
              $set: {
                school: roleDoc.school,
                role: roleDoc._id,
                roleKey: roleDoc.key,
                moduleKey: item.moduleKey,
                submoduleKey: item.submoduleKey,
                actions: makeActions(["view", "export"]),
              },
            },
            upsert: true,
          },
        });
      }
    }
    if (ops.length > 0) await RolePermission.bulkWrite(ops, { ordered: false });
    await migrationsCol.insertOne({ key: migrationKeyV31, appliedAt: new Date() });
  }

  if (!existingV32) {
    const studentRoles = await Role.find({ key: "student" }).select("_id school").lean();
    if (studentRoles.length > 0) {
      const removedKeys = [
        "student_info.leave_records",
        "exam.hall_ticket",
        "exam.marks_report",
        "exam.test_assignment",
        "student_bank.transactions",
        "library.book_list",
        "academic_content.upload_content",
        "behaviour.my_escalations",
      ];
      await RolePermission.deleteMany({
        role: { $in: studentRoles.map((r) => r._id) },
        submoduleKey: { $in: removedKeys },
      });
    }
    await migrationsCol.insertOne({ key: migrationKeyV32, appliedAt: new Date() });
  }

  return { skipped: false, updatedRoles: teacherRoles.length };
}

module.exports = {
  DEFAULT_28_ROLES,
  buildDefaultPermissionsForRole,
  ensureGlobalPermissionsCatalog,
  seedSchoolRbac,
  resetRolePermissionsToDefault,
  syncTeacherAcademicsAndCurriculumPermissions,
};
