const SYSTEM_SMS_TEMPLATES = [
  {
    key: "login-reset-otp",
    name: "Login / reset OTP",
    category: "Login & Account",
    content: "Dear User {username}, your OTP is {otp}. Do not share this OTP with anyone. Regards-{regards}",
  },
  {
    key: "student-username",
    name: "Student username",
    category: "Login & Account",
    content: "Dear Parents, your child {student_name} username is {username}. Use Forgot Password if you need to reset it. Regards-{regards}",
  },
  {
    key: "staff-username",
    name: "Staff username",
    category: "Login & Account",
    content: "Dear Staff {staff_name}, your username is {username}. Use Forgot Password if you need to reset it. Regards-{regards}",
  },
  {
    key: "app-login-credentials",
    name: "App login credentials",
    category: "Login & Account",
    content: "Dear Parents, install {school_name} App. Username: {username}; password: {password}. Regards-{regards}",
  },
  {
    key: "fee-payment-received",
    name: "Fee payment received",
    category: "Fees",
    content: "Dear Parents, Rs. {amount} received for {student_name} on {date}. Receipt: {receipt_no}. Regards-{regards}",
  },
  {
    key: "fee-due-reminder",
    name: "Fee due reminder",
    category: "Fees",
    content: "Fee reminder for {student_name}: total fee {total_fee}, paid {paid_fee}, balance {balance}. Regards-{regards}",
  },
  {
    key: "registration-completed",
    name: "Registration completed",
    category: "Admission & Enquiry",
    content: "Registration for {student_name} is complete. Amount received: Rs. {amount}. Regards-{regards}",
  },
  {
    key: "admission-completed",
    name: "Admission completed",
    category: "Admission & Enquiry",
    content: "Dear {father_name}, admission for {student_name} is complete. Username: {username}. Regards-{regards}",
  },
  {
    key: "admission-enquiry-received",
    name: "Admission enquiry received",
    category: "Admission & Enquiry",
    content: "Dear {name}, thank you for contacting {school_name}. We will respond shortly. Regards-{regards}",
  },
  {
    key: "visitor-thank-you",
    name: "Visitor thank you",
    category: "Admission & Enquiry",
    content: "Dear {name}, thank you for visiting {school_name}. We are happy to help. Regards-{regards}",
  },
  {
    key: "student-absent-auto",
    name: "Student absent (auto)",
    category: "Attendance",
    content: "Dear Parents, {student_name} is marked absent on {date}. Regards-{regards}",
  },
  {
    key: "staff-absent-auto",
    name: "Staff absent (auto)",
    category: "Attendance",
    content: "Dear {staff_name}, you are marked absent on {date}. Regards-{regards}",
  },
  {
    key: "attendance-status",
    name: "Attendance status (report page)",
    category: "Attendance",
    content: "Dear Parents, {student_name} is marked {status} on {date}. Regards-{regards}",
  },
  {
    key: "student-check-in",
    name: "Student check-in (biometric)",
    category: "Attendance",
    content: "{student_name} checked in at {time} on {date}. Regards-{regards}",
  },
  {
    key: "student-check-out",
    name: "Student check-out (biometric)",
    category: "Attendance",
    content: "{student_name} checked out at {time} on {date}. Regards-{regards}",
  },
  {
    key: "staff-check-in",
    name: "Staff check-in (biometric)",
    category: "Attendance",
    content: "Dear {staff_name}, your attendance was recorded at {time}. Regards-{regards}",
  },
  {
    key: "staff-check-out",
    name: "Staff check-out (biometric)",
    category: "Attendance",
    content: "Dear {staff_name}, your departure was recorded at {time}. Regards-{regards}",
  },
  {
    key: "holiday-notice",
    name: "Holiday notice",
    category: "General",
    content: "Dear Parents and Staff, school will be closed on {date} for {holiday}. Regards-{regards}",
  },
  {
    key: "event-invitation",
    name: "Event invitation",
    category: "General",
    content: "Dear Parents and Staff, you are invited to {event} on {date}. Regards-{regards}",
  },
  {
    key: "student-birthday-wish",
    name: "Student birthday wish",
    category: "General",
    content: "Dear Parents, best wishes to {student_name} on their birthday from {school_name}.",
  },
  {
    key: "exam-schedule",
    name: "Exam schedule",
    category: "Exams",
    content: "Exam schedule for {student_name}, {exam_name}: {schedule}. Regards-{regards}",
  },
  {
    key: "sell-due-reminder",
    name: "Sell due reminder",
    category: "Inventory",
    content: "Due reminder for {student_name}: total {total_amount}, paid {paid_amount}, balance {balance}. Regards-{regards}",
  },
];

const mergeSmsTemplateRecords = (records = []) => {
  const keysByName = new Map(SYSTEM_SMS_TEMPLATES.map((template) => [template.name.toLowerCase(), template.key]));
  const customRecords = [];
  const overridesByKey = new Map();
  records.forEach((record) => {
    const recordName = String(record.data?.smsName || record.name || "").trim().toLowerCase();
    const key = record.data?.templateKey || keysByName.get(recordName);
    if (record.data?.templateType === "system" || key) {
      if (key && !overridesByKey.has(key)) overridesByKey.set(key, record);
    } else {
      customRecords.push(record);
    }
  });

  return {
    systemMessages: SYSTEM_SMS_TEMPLATES.map((template) => {
      const override = overridesByKey.get(template.key);
      return {
        _id: override?._id || template.key,
        key: template.key,
        name: template.name,
        category: template.category,
        content: override?.data?.smsContent || template.content,
        dltTemplateId: override?.data?.dltTemplateId || "",
      };
    }),
    myTemplates: customRecords.map((record) => ({
      _id: record._id,
      name: record.data?.smsName || record.name || "",
      category: record.data?.category || "",
      content: record.data?.smsContent || "",
      dltTemplateId: record.data?.dltTemplateId || "",
      active: record.active !== false,
    })),
  };
};

const getSmsTemplateOptions = (records = []) => {
  const { systemMessages, myTemplates } = mergeSmsTemplateRecords(records);
  return [...systemMessages, ...myTemplates]
    .filter((template) => template.active !== false)
    .map(({ _id, name, content }) => ({ _id, name, content }));
};

module.exports = { SYSTEM_SMS_TEMPLATES, mergeSmsTemplateRecords, getSmsTemplateOptions };
