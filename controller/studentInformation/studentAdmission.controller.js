const mongoose = require('mongoose');
const StudentAdmission = require('../../model/studentInformation/studentAdmission.model');
const StudentCategory = require('../../model/studentInformation/studentCategory.model');
const StudentHouse = require('../../model/studentInformation/studentHouse.model');
const FeeRebateRule = require('../../model/studentFee/feeRebateRule.model');
const ClassModel = require('../../model/class.model');
const SectionModel = require('../../model/section.model');
const MasterConfiguration = require('../../model/masterConfiguration.model');
const TransportResource = require('../../model/transportResource.model');
const HostelResource = require('../../model/hostelResource.model');
const {
  syncStudentAdmissionTransportHostelResources,
  syncStudentUnpaidFeeCollections,
} = require('../../utils/studentTransportHostelFee');
const School = require('../../model/role/school.model');
const Student = require('../../model/role/student.model');
const Parent = require('../../model/role/parent.model');
const RbacRole = require('../../model/rbac/Role.model');
const RbacUserRoleAssignment = require('../../model/rbac/UserRoleAssignment.model');
const { seedSchoolRbac } = require('../../services/rbacSeed.service');
const { uploadStudentPhotoDataUrl, deleteFromCloudinary } = require('../../utils/cloudinaryUpload');
const { compareByRollAsc, sortByRollAsc } = require('../../utils/studentRollSort');
const bcrypt = require('bcrypt');

const resolveStudentPhotoUrl = async (rawPhoto) => {
  const val = String(rawPhoto || '').trim();
  if (!val) return '';
  if (/^data:image\//i.test(val)) {
    if (val.length > 10 * 1024 * 1024) {
      const err = new Error('Photo is too large after compression (max 7 MB).');
      err.statusCode = 413;
      throw err;
    }
    return uploadStudentPhotoDataUrl(val);
  }
  return val;
};

const assignPortalRbacRole = async (schoolId, userId, userName, userEmail, userType, roleKey) => {
  if (!schoolId || !userId) return;
  await seedSchoolRbac(schoolId);
  const role = await RbacRole.findOne({
    school: schoolId,
    key: roleKey,
    active: { $ne: false },
  }).select('_id key name').lean();

  await RbacUserRoleAssignment.findOneAndUpdate(
    { school: schoolId, userId: String(userId) },
    {
      school: schoolId,
      userId: String(userId),
      userName: String(userName || '').trim(),
      userEmail: String(userEmail || '').trim().toLowerCase(),
      userType,
      roleKeys: [roleKey],
      roles: role?._id ? [role._id] : [],
      active: true,
    },
    { upsert: true, new: true }
  );
};

// Increment trailing digits of an alphanumeric code (e.g. ADMIN410 -> ADMIN411, APS09 -> APS10)
const incrementCode = (lastCode, fallbackPrefix = 'ADMIN', startNum = '001') => {
  const clean = String(lastCode || '').trim();
  if (!clean) return `${fallbackPrefix}${startNum}`;
  const match = clean.match(/^(.*?)(\d+)$/);
  if (!match) return `${clean}1`;
  const [, prefix, numStr] = match;
  const next = String(parseInt(numStr, 10) + 1).padStart(numStr.length, '0');
  return `${prefix}${next}`;
};

// Build a clean school prefix for student usernames (uses School.shortName first, else school_name initials)
const buildSchoolPrefix = (schoolDoc) => {
  const shortClean = String(schoolDoc?.shortName || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (shortClean) return shortClean;
  const words = String(schoolDoc?.school_name || '')
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-z0-9]/g, ''))
    .filter(Boolean);
  if (!words.length) return 'STD';
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words.map((w) => w[0]).join('').toUpperCase().slice(0, 5);
};

// Given newest-first list of codes, take the latest entry's prefix and return the highest number
// sharing that prefix + its guaranteed-unique next code.
const computeNextFromLatest = (newestFirstValues = [], fallbackPrefix = 'ADMIN', startNum = '001') => {
  const nonEmpty = newestFirstValues.map((v) => String(v || '').trim()).filter(Boolean);
  const existingSet = new Set(nonEmpty.map((v) => v.toLowerCase()));
  if (!nonEmpty.length) {
    return { last: '', next: `${fallbackPrefix}${startNum}` };
  }
  const latest = nonEmpty[0];
  const latestMatch = latest.match(/^(.*?)(\d+)$/);
  let last = latest;
  if (latestMatch) {
    const targetPrefix = latestMatch[1].toLowerCase();
    let bestNum = parseInt(latestMatch[2], 10);
    nonEmpty.forEach((code) => {
      const m = code.match(/^(.*?)(\d+)$/);
      if (m && m[1].toLowerCase() === targetPrefix) {
        const n = parseInt(m[2], 10);
        if (n > bestNum) {
          bestNum = n;
          last = code;
        }
      }
    });
  }
  let next = incrementCode(last, fallbackPrefix, startNum);
  let guard = 0;
  while (existingSet.has(next.toLowerCase()) && guard < 500) {
    next = incrementCode(next, fallbackPrefix, startNum);
    guard += 1;
  }
  return { last, next };
};

// Compute next school-prefixed username (e.g. APS494 -> APS495) from existing usernames & Student emails
const computeNextSchoolUsername = (schoolPrefix, admissionUsernames = [], studentEmails = []) => {
  const allCandidates = [
    ...admissionUsernames.map((u) => String(u || '').trim()),
    ...studentEmails.map((em) => String(em || '').split('@')[0].trim()),
  ].filter(Boolean);
  const existingSet = new Set(allCandidates.map((v) => v.toLowerCase()));
  const rx = new RegExp(`^${schoolPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d+)$`, 'i');

  let last = '';
  let bestNum = -1;
  allCandidates.forEach((u) => {
    const m = u.match(rx);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > bestNum) {
        bestNum = n;
        last = `${schoolPrefix}${m[1]}`;
      }
    }
  });

  let next = last ? incrementCode(last, schoolPrefix, '001') : `${schoolPrefix}001`;
  let guard = 0;
  while (existingSet.has(next.toLowerCase()) && guard < 1000) {
    next = incrementCode(next, schoolPrefix, '001');
    guard += 1;
  }
  return { last, next };
};

const masterLabels = (docs = []) => {
  const set = new Set();
  docs.forEach((d) => {
    const label = String(
      d.data?.statusLabel || d.data?.shiftName || d.data?.sessionName || d.name || d.data?.name || d.data?.title || ''
    ).trim();
    if (label) set.add(label);
  });
  return [...set];
};

const uniqueList = (...lists) => {
  const seen = new Set();
  const out = [];
  lists.flat().forEach((item) => {
    const val = String(item || '').trim();
    if (!val) return;
    const key = val.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(val);
    }
  });
  return out;
};

// Helper function to generate random password
const generatePassword = (length = 6) => {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let password = '';
  for (let i = 0; i < length; i++) {
    password += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return password;
};

const toObjectId = (id) => (mongoose.Types.ObjectId.isValid(id) ? new mongoose.Types.ObjectId(id) : null);

const escapeRegex = (s) => String(s || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const buildFilter = (query, schoolId, { currentSession = '' } = {}) => {
  const filter = { school: schoolId };

  if (query.search) {
    const rx = new RegExp(query.search.trim(), 'i');
    filter.$or = [
      { firstName: rx },
      { lastName: rx },
      { username: rx },
      { admissionNo: rx },
      { apaarId: rx },
      { penNumber: rx },
      { registrationNo: rx },
      { biometricId: rx },
      { rollNumber: rx },
      { mobileNumber: rx },
      { smsNumber: rx },
      { whatsappNumber: rx },
      { fatherName: rx },
    ];
  }

  if (query.username) {
    filter.username = new RegExp(String(query.username).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  }
  if (query.admissionNo) {
    filter.admissionNo = new RegExp(String(query.admissionNo).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  }
  if (query.rollNumber) {
    filter.rollNumber = new RegExp(String(query.rollNumber).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  }
  if (query.studentType) {
    const st = String(query.studentType).trim();
    if (st.toLowerCase() === 'none') {
      filter.$and = [...(filter.$and || []), { $or: [{ studentType: '' }, { studentType: 'None' }, { studentType: { $exists: false } }] }];
    } else {
      filter.studentType = new RegExp(`^${st.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    }
  }
  if (query.statusMode === 'active') {
    filter.isDisabled = { $ne: true };
    filter.status = { $ne: 'Inactive' };
  } else if (query.statusMode === 'inactive') {
    filter.$and = [...(filter.$and || []), { $or: [{ isDisabled: true }, { status: 'Inactive' }] }];
  }
  if (query.studentStatus) {
    const ss = String(query.studentStatus).trim().toUpperCase();
    if (ss === 'CURRENTLY STUDYING') {
      filter.$and = [...(filter.$and || []), {
        studentStatus: { $nin: ['PASSOUT', 'DROPOUT', 'Passout', 'Dropout', 'passout', 'dropout'] },
      }];
    } else if (ss) {
      filter.studentStatus = new RegExp(`^\\s*${escapeRegex(ss)}\\s*$`, 'i');
    }
  }
  if (query.session) {
    const sess = String(query.session).trim();
    const sessRx = new RegExp(`^\\s*${escapeRegex(sess)}\\s*$`, 'i');
    const isCurrent = query.includeUnassignedSession === 'true'
      || (currentSession && sess.toLowerCase() === String(currentSession).trim().toLowerCase());
    // Active students currently enrolled belong to the current session even if originally admitted in an earlier session
    if (!isCurrent) {
      filter.admissionSession = sessRx;
    }
  }

  if (query.class) {
    const classId = toObjectId(query.class);
    if (classId) filter.class = classId;
  }

  if (query.section) {
    filter.section = new RegExp(`^\\s*${escapeRegex(query.section)}\\s*$`, 'i');
  }
  if (query.gender) {
    filter.gender = new RegExp(`^\\s*${escapeRegex(query.gender)}\\s*$`, 'i');
  }
  if (query.category) {
    filter.category = new RegExp(`^\\s*${escapeRegex(query.category)}\\s*$`, 'i');
  }

  if (query.admissionYear) {
    const year = Number(query.admissionYear);
    if (!Number.isNaN(year)) {
      const start = new Date(year, 0, 1);
      const end = new Date(year + 1, 0, 1);
      filter.admissionDate = { $gte: start, $lt: end };
    }
  }

  return filter;
};

const DIRECT_STRING_FIELDS = new Set([
  'rollNumber', 'section', 'username', 'admissionNo', 'registrationNo', 'ledgerFolioNo',
  'apaarId', 'penNumber', 'biometricId', 'biometricShift', 'admissionSession',
  'fatherName', 'motherName', 'email', 'house', 'studentType', 'gender', 'religion',
  'caste', 'category', 'disability', 'bloodGroup', 'aadharNumber', 'height', 'weight',
  'modeOfTransport', 'pickupPoint', 'hostelRoomType', 'address', 'permanentAddress',
  'city', 'state', 'country', 'pincode', 'additionalInfo', 'healthAllergies',
  'recentMedicalIssues', 'whatsappNumber',
]);

const DATE_FIELDS = new Set(['dateOfBirth', 'admissionDate']);

const applySingleStudentFieldUpdate = async (schoolId, studentId, field, rawValue) => {
  if (!mongoose.Types.ObjectId.isValid(studentId)) {
    return { error: 'Invalid student ID.' };
  }
  const cleanField = String(field || '').trim();
  const strVal = rawValue === null || rawValue === undefined ? '' : String(rawValue).trim();
  const $set = {};
  const studentUserSync = {};

  if (cleanField === 'name') {
    if (!strVal) return { error: 'Student name cannot be empty.' };
    const parts = strVal.split(/\s+/);
    $set.firstName = parts[0] || '';
    $set.lastName = parts.slice(1).join(' ');
    studentUserSync.name = strVal;
  } else if (cleanField === 'class') {
    if (!mongoose.Types.ObjectId.isValid(strVal)) {
      return { error: 'Please select a valid class.' };
    }
    $set.class = new mongoose.Types.ObjectId(strVal);
    studentUserSync.student_class = $set.class;
  } else if (cleanField === 'smsNumber') {
    $set.smsNumber = strVal;
    $set.mobileNumber = strVal;
    studentUserSync.guardian_phone = strVal;
  } else if (cleanField === 'otherNumber') {
    $set.otherNumber = strVal;
    $set.alternateMobileNumber = strVal;
  } else if (cleanField === 'studentStatus') {
    const upper = strVal.toUpperCase();
    if (!['CURRENTLY STUDYING', 'DROPOUT', 'PASSOUT'].includes(upper)) {
      return { error: 'Invalid student status.' };
    }
    $set.studentStatus = upper;
    if (upper === 'CURRENTLY STUDYING') {
      $set.status = 'Active';
      $set.isDisabled = false;
      $set.disabledAt = null;
      $set.disableReason = '';
    }
  } else if (DATE_FIELDS.has(cleanField)) {
    if (!strVal) {
      $set[cleanField] = null;
    } else {
      const parsed = new Date(strVal);
      if (Number.isNaN(parsed.getTime())) return { error: 'Invalid date format.' };
      $set[cleanField] = parsed;
    }
  } else if (DIRECT_STRING_FIELDS.has(cleanField)) {
    if (cleanField === 'admissionNo' && !strVal) {
      return { error: 'Admission No cannot be empty.' };
    }
    if ((cleanField === 'admissionNo' || cleanField === 'username') && strVal) {
      const dup = await StudentAdmission.findOne({
        school: schoolId,
        _id: { $ne: studentId },
        [cleanField]: strVal,
      }).select('_id').lean();
      if (dup) {
        return { error: `${cleanField === 'admissionNo' ? 'Admission No' : 'Username'} "${strVal}" already exists.` };
      }
    }
    $set[cleanField] = cleanField === 'studentType' ? (strVal || 'None') : strVal;
    if (cleanField === 'rollNumber') studentUserSync.roll_number = strVal;
    if (cleanField === 'gender') studentUserSync.gender = strVal;
    if (cleanField === 'address') studentUserSync.address = strVal;
    if (cleanField === 'fatherName') studentUserSync.guardian = strVal;
    if (cleanField === 'modeOfTransport') {
      $set.transportEnabled = Boolean(strVal && !['Self', 'Walking', 'Parent Drop'].includes(strVal));
    }
    if (cleanField === 'pickupPoint' && strVal) {
      $set.transportEnabled = true;
    }
    if (cleanField === 'hostelRoomType') {
      $set.hostelEnabled = Boolean(strVal);
    }
  } else {
    return { error: `Field "${cleanField}" cannot be edited here.` };
  }

  const updated = await StudentAdmission.findOneAndUpdate(
    { _id: studentId, school: schoolId },
    { $set },
    { new: true }
  )
    .populate('class', 'class_text class_num')
    .populate('studentUser', 'email')
    .lean();

  if (!updated) return { error: 'Student not found.' };

  if (updated.studentUser && Object.keys(studentUserSync).length) {
    const userId = typeof updated.studentUser === 'object' ? updated.studentUser._id : updated.studentUser;
    await Student.findByIdAndUpdate(userId, { $set: studentUserSync }).catch(() => {});
  }

  if (['modeOfTransport', 'pickupPoint', 'hostelRoomType', 'studentType'].includes(cleanField)) {
    await syncStudentAdmissionTransportHostelResources(schoolId, updated).catch(() => {});
    await syncStudentUnpaidFeeCollections(schoolId, updated._id, { studentDoc: updated }).catch(() => {});
  }

  return { data: updated };
};

const extractNumericKey = (val) => {
  const m = String(val ?? '').trim().match(/\d+/);
  if (!m) return Number.POSITIVE_INFINITY;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY;
};

const compareNumericField = (a, b, primaryField, sortDir) => {
  const ka = extractNumericKey(a[primaryField]);
  const kb = extractNumericKey(b[primaryField]);
  const aMissing = ka === Number.POSITIVE_INFINITY;
  const bMissing = kb === Number.POSITIVE_INFINITY;
  if (aMissing !== bMissing) return aMissing ? 1 : -1;
  if (ka !== kb) return (ka - kb) * sortDir;

  const sa = String(a[primaryField] ?? '').trim();
  const sb = String(b[primaryField] ?? '').trim();
  if (sa !== sb) return sa.localeCompare(sb, undefined, { numeric: true }) * sortDir;

  const secondaryField = primaryField === 'rollNumber' ? 'admissionNo' : 'rollNumber';
  const secA = extractNumericKey(a[secondaryField]);
  const secB = extractNumericKey(b[secondaryField]);
  const secAMissing = secA === Number.POSITIVE_INFINITY;
  const secBMissing = secB === Number.POSITIVE_INFINITY;
  if (secAMissing !== secBMissing) return secAMissing ? 1 : -1;
  if (secA !== secB) return (secA - secB) * sortDir;

  const secSa = String(a[secondaryField] ?? '').trim();
  const secSb = String(b[secondaryField] ?? '').trim();
  if (secSa !== secSb) return secSa.localeCompare(secSb, undefined, { numeric: true }) * sortDir;

  const nameA = String(a.firstName || '').trim().toLowerCase();
  const nameB = String(b.firstName || '').trim().toLowerCase();
  if (nameA !== nameB) return nameA.localeCompare(nameB);

  return String(a._id).localeCompare(String(b._id));
};

module.exports = {
  async getStudents(req, res) {
    try {
      const schoolId = req.user.schoolId || req.user.id;
      const page = Math.max(parseInt(req.query.page || '1', 10), 1);
      const limit = Math.min(10000, Math.max(parseInt(req.query.limit || '25', 10), 1));
      const skip = (page - 1) * limit;

      let currentSession = '';
      if (req.query.session) {
        const sessionDocs = await MasterConfiguration.find({
          school: schoolId,
          active: { $ne: false },
          module: 'session',
        }).sort({ 'data.order': 1, createdAt: -1 }).select('name data').lean();
        const curDoc = sessionDocs.find((d) => d.data?.isCurrentSession) || sessionDocs[0];
        currentSession = String(curDoc?.name || curDoc?.data?.sessionName || curDoc?.data?.name || '').trim();
      }

      const filter = buildFilter(req.query, schoolId, { currentSession });
      const ALLOWED_SORT = {
        username: 'username',
        admissionNo: 'admissionNo',
        rollNumber: 'rollNumber',
        firstName: 'firstName',
        section: 'section',
        biometricId: 'biometricId',
        biometricShift: 'biometricShift',
        studentType: 'studentType',
        createdAt: 'createdAt',
      };
      const sortField = ALLOWED_SORT[req.query.sortBy] || 'rollNumber';
      const sortDir = req.query.sortOrder
        ? (req.query.sortOrder === 'desc' ? -1 : 1)
        : (sortField === 'createdAt' ? -1 : 1);
      const sortObj = { [sortField]: sortDir, _id: -1 };

      let data;
      let total;

      if (sortField === 'rollNumber' || sortField === 'admissionNo') {
        const allDocs = await StudentAdmission.find(filter)
          .populate('class', 'class_text class_num')
          .populate('studentUser', 'email')
          .lean();
        if (sortField === 'rollNumber') {
          allDocs.sort((a, b) => compareByRollAsc(a, b, { dir: sortDir }));
        } else {
          allDocs.sort((a, b) => compareNumericField(a, b, sortField, sortDir));
        }
        total = allDocs.length;
        data = allDocs.slice(skip, skip + limit);
      } else {
        [data, total] = await Promise.all([
          StudentAdmission.find(filter)
            .populate('class', 'class_text class_num')
            .populate('studentUser', 'email')
            .sort(sortObj)
            .skip(skip)
            .limit(limit)
            .lean(),
          StudentAdmission.countDocuments(filter),
        ]);
      }

      return res.status(200).json({
        success: true,
        data,
        pagination: {
          total,
          page,
          limit,
          pages: Math.ceil(total / limit) || 1,
        },
      });
    } catch (error) {
      console.error('getStudents error', error);
      return res.status(500).json({ success: false, message: 'Failed to fetch student admissions.' });
    }
  },

  async updateStudentPhoto(req, res) {
    try {
      const schoolId = req.user.schoolId || req.user.id;
      const photo = String(req.body?.photo || '').trim();
      if (!photo) return res.status(400).json({ success: false, message: 'Photo is required.' });
      const existing = await StudentAdmission.findOne({ _id: req.params.id, school: schoolId })
        .select('photo studentUser')
        .lean();
      if (!existing) return res.status(404).json({ success: false, message: 'Student not found.' });

      const photoUrl = await resolveStudentPhotoUrl(photo);
      const student = await StudentAdmission.findOneAndUpdate(
        { _id: req.params.id, school: schoolId },
        { $set: { photo: photoUrl } },
        { new: true }
      ).populate('class', 'class_text class_num').lean();
      if (!student) return res.status(404).json({ success: false, message: 'Student not found.' });
      if (student.studentUser) {
        await Student.findByIdAndUpdate(student.studentUser, { $set: { student_image: photoUrl } }).catch(() => {});
      }
      if (existing.photo && existing.photo !== photoUrl && existing.photo.includes('cloudinary.com')) {
        deleteFromCloudinary(existing.photo).catch(() => {});
      }
      return res.status(200).json({ success: true, message: 'Student photo updated.', data: student });
    } catch (error) {
      console.error('updateStudentPhoto error', error);
      return res.status(error.statusCode || 500).json({
        success: false,
        message: error.message || 'Failed to update student photo.',
      });
    }
  },

  async updateStudentField(req, res) {
    try {
      const schoolId = req.user.schoolId || req.user.id;
      const { field, value } = req.body || {};
      const result = await applySingleStudentFieldUpdate(schoolId, req.params.id, field, value);
      if (result.error) {
        return res.status(400).json({ success: false, message: result.error });
      }
      return res.status(200).json({ success: true, message: 'Student detail updated.', data: result.data });
    } catch (error) {
      console.error('updateStudentField error', error);
      return res.status(500).json({ success: false, message: error.message || 'Failed to update student field.' });
    }
  },

  async bulkUpdateStudentField(req, res) {
    try {
      const schoolId = req.user.schoolId || req.user.id;
      const { field, updates } = req.body || {};
      if (!field || !Array.isArray(updates) || !updates.length) {
        return res.status(400).json({ success: false, message: 'Field and non-empty updates list are required.' });
      }
      const updated = [];
      const errors = [];
      for (const item of updates) {
        const result = await applySingleStudentFieldUpdate(schoolId, item.id, field, item.value);
        if (result.error) errors.push({ id: item.id, message: result.error });
        else updated.push(result.data);
      }
      return res.status(200).json({
        success: errors.length === 0,
        message: errors.length
          ? `Updated ${updated.length} student(s); ${errors.length} failed.`
          : `Updated ${updated.length} student(s) successfully.`,
        updatedCount: updated.length,
        failedCount: errors.length,
        updated,
        errors,
      });
    } catch (error) {
      console.error('bulkUpdateStudentField error', error);
      return res.status(500).json({ success: false, message: error.message || 'Bulk update failed.' });
    }
  },

  async getStudentById(req, res) {
    try {
      const schoolId = req.user.schoolId || req.user.id;
      const student = await StudentAdmission.findOne({ _id: req.params.id, school: schoolId })
        .populate('class', 'class_text class_num')
        .populate('studentUser', 'email name')
        .populate('parentUser', 'email name')
        .lean();
      
      if (!student) return res.status(404).json({ success: false, message: 'Student admission not found.' });
      
      // Show the username tied to each portal account; strip legacy -<admissionId> suffix if clean username is free.
      let loginDetails = null;
      if (student.studentUser || student.parentUser || student.studentPassword) {
        const legacySuffix = `-${String(student._id)}`;
        let studentEmail = student.studentUser?.email || '';
        let parentEmail = student.parentUser?.email || '';

        if (student.studentUser?._id && studentEmail.endsWith(`${legacySuffix}@school.com`)) {
          const cleanStudentEmail = `${studentEmail.slice(0, -(`${legacySuffix}@school.com`.length))}@school.com`;
          const conflict = await Student.findOne({ email: cleanStudentEmail, _id: { $ne: student.studentUser._id } }).select('_id').lean();
          if (!conflict) {
            await Student.updateOne({ _id: student.studentUser._id }, { $set: { email: cleanStudentEmail } });
            await RbacUserRoleAssignment.updateMany(
              { school: student.school, userId: String(student.studentUser._id) },
              { $set: { userEmail: cleanStudentEmail.toLowerCase() } }
            );
            studentEmail = cleanStudentEmail;
          }
        }

        if (student.parentUser?._id && parentEmail.endsWith(`${legacySuffix}@school.com`)) {
          const cleanParentEmail = `${parentEmail.slice(0, -(`${legacySuffix}@school.com`.length))}@school.com`;
          const conflict = await Parent.findOne({ email: cleanParentEmail, _id: { $ne: student.parentUser._id } }).select('_id').lean();
          if (!conflict) {
            await Parent.updateOne({ _id: student.parentUser._id }, { $set: { email: cleanParentEmail } });
            await RbacUserRoleAssignment.updateMany(
              { school: student.school, userId: String(student.parentUser._id) },
              { $set: { userEmail: cleanParentEmail.toLowerCase() } }
            );
            parentEmail = cleanParentEmail;
          }
        }

        const studentUsername = studentEmail.split("@")[0]
          || student.username
          || `std${student.admissionNo}`;
        const parentUsername = parentEmail.split("@")[0]
          || `parent${student.admissionNo}`;
        loginDetails = {
          studentUsername,
          parentUsername,
          studentEmail: studentEmail || `${studentUsername}@school.com`,
          parentEmail: parentEmail || `${parentUsername}@school.com`,
          studentPassword: student.studentPassword || null,
          parentPassword: student.parentPassword || null,
        };
      }
      
      return res.status(200).json({ success: true, data: { ...student, loginDetails } });
    } catch (error) {
      console.error('getStudentById error', error);
      return res.status(500).json({ success: false, message: 'Failed to fetch student admission.' });
    }
  },

  async createStudent(req, res) {
    try {
      const schoolId = req.user.schoolId || req.user.id;
      
      // Clean up the payload - remove empty strings and handle new fields
      const {
        name,
        fullName,
        firstName: rawFirst,
        lastName: rawLast,
        photo,
        aadharNumber,
        whatsappNumber,
        smsNumber,
        otherNumber,
        mobileNumber,
        alternateMobileNumber,
        modeOfTransport,
        transportEnabled,
        route,
        pickupPoint,
        transportFeesMonth,
        hostelRoomType,
        hostelEnabled,
        hostel,
        roomNumber,
        studentType,
        feesDetails,
        ...restData
      } = req.body;

      // Support single "Name" field as well as firstName/lastName
      let firstName = String(rawFirst || '').trim();
      let lastName = String(rawLast || '').trim();
      const combined = String(name || fullName || '').trim();
      if (!firstName && combined) {
        const parts = combined.split(/\s+/);
        firstName = parts[0] || '';
        lastName = parts.slice(1).join(' ');
      }
      if (!firstName) {
        return res.status(400).json({ success: false, message: 'Student name is required.' });
      }

      const resolvedMobile = String(smsNumber || mobileNumber || whatsappNumber || '').trim();
      const resolvedAlt = String(otherNumber || alternateMobileNumber || '').trim();
      const resolvedTransportEnabled = Boolean(
        transportEnabled || pickupPoint || (modeOfTransport && !['Self', 'Walking', 'Parent Drop', ''].includes(modeOfTransport))
      );
      const resolvedHostelEnabled = Boolean(
        hostelEnabled || hostelRoomType || studentType === 'Hosteller'
      );

      const resolvedPhoto = photo ? await resolveStudentPhotoUrl(photo) : '';

      const payload = {
        ...restData,
        school: schoolId,
        firstName,
        lastName,
        photo: resolvedPhoto,
        aadharNumber: aadharNumber || '',
        whatsappNumber: String(whatsappNumber || '').trim(),
        smsNumber: String(smsNumber || resolvedMobile).trim(),
        otherNumber: resolvedAlt,
        mobileNumber: resolvedMobile,
        alternateMobileNumber: resolvedAlt,
        studentType: studentType || 'None',
        modeOfTransport: modeOfTransport || 'Self',
        transportEnabled: resolvedTransportEnabled,
        route: (resolvedTransportEnabled && route) ? route : null,
        pickupPoint: String(pickupPoint || '').trim(),
        transportFeesMonth: (resolvedTransportEnabled && transportFeesMonth) ? transportFeesMonth : '',
        hostelRoomType: String(hostelRoomType || '').trim(),
        hostelEnabled: resolvedHostelEnabled,
        hostel: (resolvedHostelEnabled && hostel) ? hostel : null,
        roomNumber: (resolvedHostelEnabled && roomNumber) ? roomNumber : '',
        feesDetails: feesDetails || [],
      };

      // Create student admission
      const student = await StudentAdmission.create(payload);

      // Generate login credentials (prefer entered username if provided)
      const cleanUser = String(student.username || '').trim().replace(/[^a-zA-Z0-9._-]/g, '');
      let studentUsername = cleanUser || `std${student.admissionNo}`;
      const existingEmail = await Student.findOne({ email: `${studentUsername}@school.com` }).select('_id').lean();
      if (existingEmail) studentUsername = `std${student.admissionNo}_${String(student._id).slice(-4)}`;

      let parentUsername = `parent${student.admissionNo}`;
      const existingParent = await Parent.findOne({ email: `${parentUsername}@school.com` }).select('_id').lean();
      if (existingParent) parentUsername = `parent${student.admissionNo}_${String(student._id).slice(-4)}`;

      const studentPassword = generatePassword(5);
      const parentPassword = generatePassword(6);
      
      // Hash passwords
      const hashedStudentPassword = await bcrypt.hash(studentPassword, 10);
      const hashedParentPassword = await bcrypt.hash(parentPassword, 10);
      
      // Create Student User Account
      const studentUser = await Student.create({
        school: schoolId,
        email: `${studentUsername}@school.com`,
        name: `${student.firstName} ${student.lastName}`,
        password: hashedStudentPassword,
        roll_number: student.rollNumber || '',
        address: student.address || '',
        aadhar_number: student.aadharNumber || '',
        student_class: student.class,
        age: student.dateOfBirth ? String(new Date().getFullYear() - new Date(student.dateOfBirth).getFullYear()) : '',
        gender: student.gender || '',
        guardian: student.fatherName || student.guardianName || '',
        guardian_phone: student.mobileNumber || '',
        student_image: student.photo || '',
      });
      
      // Create Parent User Account
      const parentUser = await Parent.create({
        school: schoolId,
        name: student.fatherName || student.guardianName || 'Parent',
        email: `${parentUsername}@school.com`,
        password: hashedParentPassword,
        phone: student.mobileNumber || '',
        address: student.address || '',
        children: [studentUser._id],
        relation: student.fatherName ? 'Father' : 'Guardian',
      });

      await assignPortalRbacRole(
        schoolId,
        studentUser._id,
        `${student.firstName} ${student.lastName}`.trim(),
        studentUser.email,
        'Student',
        'student'
      );
      await assignPortalRbacRole(
        schoolId,
        parentUser._id,
        parentUser.name,
        parentUser.email,
        'Parent',
        'parent'
      );
      
      // Update student admission with user references and passwords using findOneAndUpdate
      await StudentAdmission.findByIdAndUpdate(student._id, {
        studentUser: studentUser._id,
        parentUser: parentUser._id,
        studentPassword: studentPassword,
        parentPassword: parentPassword,
      });
      
      await syncStudentAdmissionTransportHostelResources(schoolId, student).catch(() => {});

      const populated = await StudentAdmission.findById(student._id).populate('class', 'class_text class_num');
      
      return res.status(201).json({ 
        success: true, 
        message: 'Student admission created successfully.', 
        data: populated,
        loginCredentials: {
          studentUsername,
          studentPassword,
          parentUsername,
          parentPassword,
        }
      });
    } catch (error) {
      console.error('createStudent error:', error);
      const message = error.code === 11000 
        ? 'Admission number already exists.' 
        : error.message || 'Failed to create student admission.';
      return res.status(400).json({ success: false, message });
    }
  },

  async updateStudent(req, res) {
    try {
      const schoolId = req.user.schoolId || req.user.id;
      
      // Clean up the payload
      const {
        name,
        fullName,
        firstName: rawFirst,
        lastName: rawLast,
        photo,
        aadharNumber,
        whatsappNumber,
        smsNumber,
        otherNumber,
        mobileNumber,
        alternateMobileNumber,
        modeOfTransport,
        transportEnabled,
        route,
        pickupPoint,
        transportFeesMonth,
        hostelRoomType,
        hostelEnabled,
        hostel,
        roomNumber,
        studentType,
        feesDetails,
        ...restData
      } = req.body;

      let firstName = String(rawFirst || '').trim();
      let lastName = String(rawLast || '').trim();
      const combined = String(name || fullName || '').trim();
      if (!firstName && combined) {
        const parts = combined.split(/\s+/);
        firstName = parts[0] || '';
        lastName = parts.slice(1).join(' ');
      }

      const resolvedMobile = String(smsNumber || mobileNumber || whatsappNumber || '').trim();
      const resolvedAlt = String(otherNumber || alternateMobileNumber || '').trim();
      const resolvedTransportEnabled = Boolean(
        transportEnabled || pickupPoint || (modeOfTransport && !['Self', 'Walking', 'Parent Drop', ''].includes(modeOfTransport))
      );
      const resolvedHostelEnabled = Boolean(
        hostelEnabled || hostelRoomType || studentType === 'Hosteller'
      );

      const existing = await StudentAdmission.findOne({ _id: req.params.id, school: schoolId })
        .select('photo studentUser')
        .lean();
      if (!existing) return res.status(404).json({ success: false, message: 'Student admission not found.' });

      const hasPhotoField = photo !== undefined;
      const resolvedPhoto = hasPhotoField ? (photo ? await resolveStudentPhotoUrl(photo) : '') : undefined;

      const updateData = {
        ...restData,
        ...(firstName ? { firstName, lastName } : {}),
        ...(hasPhotoField ? { photo: resolvedPhoto } : {}),
        aadharNumber: aadharNumber || '',
        whatsappNumber: String(whatsappNumber || '').trim(),
        smsNumber: String(smsNumber || resolvedMobile).trim(),
        otherNumber: resolvedAlt,
        mobileNumber: resolvedMobile,
        alternateMobileNumber: resolvedAlt,
        studentType: studentType || 'None',
        modeOfTransport: modeOfTransport || 'Self',
        transportEnabled: resolvedTransportEnabled,
        route: (resolvedTransportEnabled && route) ? route : null,
        pickupPoint: String(pickupPoint || '').trim(),
        transportFeesMonth: (resolvedTransportEnabled && transportFeesMonth) ? transportFeesMonth : '',
        hostelRoomType: String(hostelRoomType || '').trim(),
        hostelEnabled: resolvedHostelEnabled,
        hostel: (resolvedHostelEnabled && hostel) ? hostel : null,
        roomNumber: (resolvedHostelEnabled && roomNumber) ? roomNumber : '',
        feesDetails: feesDetails || [],
      };

      // Sync isDisabled with status field
      if (restData.status === 'Inactive') {
        updateData.isDisabled = true;
        if (!updateData.disabledAt) updateData.disabledAt = new Date();
      } else if (restData.status === 'Active') {
        updateData.isDisabled = false;
        updateData.disabledAt = null;
        updateData.disableReason = '';
      }

      const student = await StudentAdmission.findOneAndUpdate(
        { _id: req.params.id, school: schoolId },
        { $set: updateData },
        { new: true, runValidators: true }
      ).populate('class', 'class_text class_num');

      if (!student) return res.status(404).json({ success: false, message: 'Student admission not found.' });
      if (hasPhotoField) {
        if (student.studentUser) {
          await Student.findByIdAndUpdate(student.studentUser, { $set: { student_image: resolvedPhoto } }).catch(() => {});
        }
        if (existing.photo && existing.photo !== resolvedPhoto && existing.photo.includes('cloudinary.com')) {
          deleteFromCloudinary(existing.photo).catch(() => {});
        }
      }
      await syncStudentAdmissionTransportHostelResources(schoolId, student).catch(() => {});
      await syncStudentUnpaidFeeCollections(schoolId, student._id, { studentDoc: student }).catch(() => {});
      return res.status(200).json({ success: true, message: 'Student admission updated successfully.', data: student });
    } catch (error) {
      console.error('updateStudent error', error);
      return res.status(400).json({ success: false, message: error.message || 'Failed to update student admission.' });
    }
  },

  async deleteStudent(req, res) {
    try {
      const schoolId = req.user.schoolId || req.user.id;
      const deleted = await StudentAdmission.findOneAndDelete({ _id: req.params.id, school: schoolId });
      if (!deleted) return res.status(404).json({ success: false, message: 'Student admission not found.' });
      if (deleted.photo && deleted.photo.includes('cloudinary.com')) {
        deleteFromCloudinary(deleted.photo).catch(() => {});
      }
      return res.status(200).json({ success: true, message: 'Student admission deleted successfully.' });
    } catch (error) {
      console.error('deleteStudent error', error);
      return res.status(500).json({ success: false, message: 'Failed to delete student admission.' });
    }
  },

  async getStudentStats(req, res) {
    try {
      const schoolId = req.user.schoolId || req.user.id;
      const [
        totalStudents, activeStudents, inactiveStudents, maleStudents, femaleStudents, rteStudents,
        newAdmissions, passoutActive, passoutInactive, dropoutActive, dropoutInactive,
      ] = await Promise.all([
        StudentAdmission.countDocuments({ school: schoolId }),
        StudentAdmission.countDocuments({ school: schoolId, isDisabled: { $ne: true }, status: { $ne: 'Inactive' } }),
        StudentAdmission.countDocuments({ school: schoolId, $or: [{ isDisabled: true }, { status: 'Inactive' }] }),
        StudentAdmission.countDocuments({ school: schoolId, isDisabled: { $ne: true }, status: { $ne: 'Inactive' }, gender: /^male$/i }),
        StudentAdmission.countDocuments({ school: schoolId, isDisabled: { $ne: true }, status: { $ne: 'Inactive' }, gender: /^female$/i }),
        StudentAdmission.countDocuments({ school: schoolId, isDisabled: { $ne: true }, status: { $ne: 'Inactive' }, studentType: /^rte$/i }),
        StudentAdmission.countDocuments({ school: schoolId, createdAt: { $gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1) } }),
        StudentAdmission.countDocuments({ school: schoolId, studentStatus: /^passout$/i, isDisabled: { $ne: true }, status: { $ne: 'Inactive' } }),
        StudentAdmission.countDocuments({ school: schoolId, studentStatus: /^passout$/i, $or: [{ isDisabled: true }, { status: 'Inactive' }] }),
        StudentAdmission.countDocuments({ school: schoolId, studentStatus: /^dropout$/i, isDisabled: { $ne: true }, status: { $ne: 'Inactive' } }),
        StudentAdmission.countDocuments({ school: schoolId, studentStatus: /^dropout$/i, $or: [{ isDisabled: true }, { status: 'Inactive' }] }),
      ]);
      return res.status(200).json({
        success: true,
        data: {
          totalStudents, activeStudents, inactiveStudents, maleStudents, femaleStudents, rteStudents,
          newAdmissions, passoutActive, passoutInactive, dropoutActive, dropoutInactive,
        },
      });
    } catch (error) {
      console.error('getStudentStats error', error);
      return res.status(500).json({ success: false, message: 'Failed to fetch stats.' });
    }
  },

  async getDropdownOptions(req, res) {
    try {
      const schoolId = req.user?.schoolId || req.user?.id || req.query?.schoolId;
      const [
        classes,
        sectionDocs,
        admSections,
        studentCategoryDocs,
        studentHouseDocs,
        admCategories,
        admReligions,
        admCastes,
        admHouses,
        admDisabilities,
        admStudentTypes,
        admStudentStatuses,
        admBiometricShifts,
        admStoppages,
        admHostelTypes,
        masterDocs,
        stoppageDocs,
        hostelRoomTypeDocs,
        rebateRuleDocs,
        allAdmissions,
        studentUsers,
        schoolDoc,
      ] = await Promise.all([
        ClassModel.find({ school: schoolId }).sort({ class_num: 1 }).select('_id class_text class_num').lean(),
        SectionModel.find({ school: schoolId, active: { $ne: false } }).sort({ position: 1, name: 1 }).select('_id name').lean(),
        StudentAdmission.distinct('section', { school: schoolId, section: { $ne: '' } }),
        StudentCategory.find({ school: schoolId }).sort({ name: 1 }).select('name').lean(),
        StudentHouse.find({ school: schoolId }).sort({ name: 1 }).select('name').lean(),
        StudentAdmission.distinct('category', { school: schoolId, category: { $ne: '' } }),
        StudentAdmission.distinct('religion', { school: schoolId, religion: { $ne: '' } }),
        StudentAdmission.distinct('caste', { school: schoolId, caste: { $ne: '' } }),
        StudentAdmission.distinct('house', { school: schoolId, house: { $ne: '' } }),
        StudentAdmission.distinct('disability', { school: schoolId, disability: { $ne: '' } }),
        StudentAdmission.distinct('studentType', { school: schoolId, studentType: { $nin: ['', 'None'] } }),
        StudentAdmission.distinct('studentStatus', { school: schoolId, studentStatus: { $ne: '' } }),
        StudentAdmission.distinct('biometricShift', { school: schoolId, biometricShift: { $ne: '' } }),
        StudentAdmission.distinct('pickupPoint', { school: schoolId, pickupPoint: { $ne: '' } }),
        StudentAdmission.distinct('hostelRoomType', { school: schoolId, hostelRoomType: { $ne: '' } }),
        MasterConfiguration.find({
          school: schoolId,
          active: { $ne: false },
          module: { $in: ['session', 'house-name', 'religion', 'caste', 'disabilities', 'school-shifts', 'user-status', 'student-type', 'student-types'] },
        }).sort({ 'data.order': 1, createdAt: -1 }).select('module name data').lean(),
        TransportResource.find({ school: schoolId, resource: 'stoppage', status: { $ne: 'Inactive' } }).select('data').lean(),
        HostelResource.find({ school: schoolId, resource: 'room-type', status: { $ne: 'Inactive' } }).select('data').lean(),
        FeeRebateRule.find({ school: schoolId, criteriaType: 'Student Type', status: { $ne: 'Inactive' } }).select('criteriaValue').lean(),
        StudentAdmission.find({ school: schoolId }).sort({ createdAt: -1, _id: -1 }).select('username admissionNo biometricId').lean(),
        Student.find({ school: schoolId }).sort({ createdAt: -1, _id: -1 }).select('email').lean(),
        schoolId ? School.findById(schoolId).select('school_name shortName school_image address city state pincode email phone officeNo helpNo affiliationNo').lean() : Promise.resolve(null),
      ]);

      const byMod = (mod) => masterDocs.filter((d) => d.module === mod);

      // 100% DB-driven Sessions (current session prioritized first)
      const sessionDocs = byMod('session');
      const currentSessionDoc = sessionDocs.find((d) => d.data?.isCurrentSession) || sessionDocs[0];
      const currentSession = String(currentSessionDoc?.name || currentSessionDoc?.data?.sessionName || currentSessionDoc?.data?.name || '').trim();
      const sessions = uniqueList(currentSession ? [currentSession] : [], masterLabels(sessionDocs));

      // 100% DB-driven Master Dropdowns (empty array -> "No Data" in UI, matching ERP behavior)
      const sectionNames = uniqueList(sectionDocs.map((s) => s.name), admSections);
      const houseList = uniqueList(masterLabels(byMod('house-name')), studentHouseDocs.map((h) => h.name), admHouses);
      const religionList = uniqueList(masterLabels(byMod('religion')), admReligions);
      const casteList = uniqueList(masterLabels(byMod('caste')), admCastes);
      const categoryList = uniqueList(
        ['GENERAL', 'OBC', 'BC', 'EWS', 'EBC', 'SC', 'ST', 'OTHERS'],
        masterLabels(byMod('caste')),
        studentCategoryDocs.map((c) => c.name),
        admCategories,
      );
      // Student Type synced directly with Fee Rebate Rules (General, Staff's Kid, RTE + any active DB rules/types)
      const studentTypeList = uniqueList(
        ['General', "Staff's Kid", 'RTE'],
        rebateRuleDocs.map((r) => r.criteriaValue),
        masterLabels(byMod('student-type')),
        masterLabels(byMod('student-types')),
        studentCategoryDocs.map((c) => c.name),
        admStudentTypes,
      );
      const disabilityList = uniqueList(masterLabels(byMod('disabilities')), admDisabilities);
      const biometricShiftList = uniqueList(masterLabels(byMod('school-shifts')), admBiometricShifts);
      // Student lifecycle status (matches CURRENTLY STUDYING / DROPOUT / PASSOUT)
      const studentStatusList = uniqueList(
        ['CURRENTLY STUDYING', 'DROPOUT', 'PASSOUT'],
        admStudentStatuses,
      );
      const stoppageList = uniqueList(
        stoppageDocs.map((d) => d.data?.stoppageName || d.data?.name || d.data?.pickupPoint || d.data?.title),
        admStoppages,
      );
      const hostelRoomTypeList = uniqueList(
        hostelRoomTypeDocs.map((d) => d.data?.roomType || d.data?.name || d.data?.title),
        admHostelTypes,
      );

      // School-based username prefix (School.shortName -> school_name initials)
      const schoolPrefix = buildSchoolPrefix(schoolDoc);
      const userSeq = computeNextSchoolUsername(
        schoolPrefix,
        allAdmissions.map((s) => s.username),
        studentUsers.map((u) => u.email),
      );

      // Next Admission No. & Biometric ID strictly incremented from the previous record
      const admSeq = computeNextFromLatest(allAdmissions.map((s) => s.admissionNo), 'ADMIN', '001');
      const bioSource = allAdmissions.map((s) => s.biometricId).filter(Boolean).length
        ? allAdmissions.map((s) => s.biometricId)
        : allAdmissions.map((s) => s.admissionNo);
      const bioSeq = computeNextFromLatest(bioSource, 'ADMIN', '001');

      return res.status(200).json({
        success: true,
        data: {
          schoolName: schoolDoc?.school_name || '',
          schoolShortName: schoolPrefix,
          school: schoolDoc ? {
            name: schoolDoc.school_name || '',
            shortName: schoolPrefix,
            logo: schoolDoc.school_image || '',
            address: [schoolDoc.address, schoolDoc.city, schoolDoc.state, schoolDoc.pincode].filter(Boolean).join(', '),
            schoolInfoAddress: schoolDoc.address || '',
            email: schoolDoc.email || '',
            phone: schoolDoc.phone || schoolDoc.officeNo || schoolDoc.helpNo || '',
            affiliationNo: schoolDoc.affiliationNo || '',
          } : null,
          classes: classes.map((cls) => ({ _id: cls._id, name: `${cls.class_text}` })),
          sections: sectionNames.map((section) => ({ _id: section, name: section })),
          sessions,
          currentSession,
          studentStatuses: studentStatusList,
          biometricShifts: biometricShiftList,
          categories: categoryList,
          religions: religionList,
          castes: casteList,
          houses: houseList,
          disabilities: disabilityList,
          stoppages: stoppageList,
          hostelRoomTypes: hostelRoomTypeList,
          studentTypes: studentTypeList,
          transportModes: ['Self', 'School Bus', 'School Van', 'Parent Drop', 'Auto / Rickshaw', 'Walking', 'Public Transport'],
          bloodGroups: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'],
          sequence: {
            schoolPrefix,
            lastUsername: userSeq.last,
            nextUsername: userSeq.next,
            lastAdmissionNo: admSeq.last,
            nextAdmissionNo: admSeq.next,
            lastBiometricId: bioSeq.last,
            nextBiometricId: bioSeq.next,
          },
          routes: [],
          hostels: [],
          rooms: [],
          feesStructure: [],
        },
      });
    } catch (error) {
      console.error('getDropdownOptions error', error);
      return res.status(500).json({ success: false, message: 'Failed to fetch dropdown options.' });
    }
  },

  async getNextRollNumber(req, res) {
    try {
      const schoolId = req.user.schoolId || req.user.id;
      const classId = toObjectId(req.query.classId);
      const section = String(req.query.section || '').trim();
      if (!classId) return res.status(200).json({ success: true, data: { nextRoll: '1' } });
      const filter = { school: schoolId, class: classId, isDisabled: { $ne: true } };
      if (section) filter.section = section;
      const list = await StudentAdmission.find(filter).select('rollNumber').lean();
      let maxRoll = 0;
      list.forEach((s) => {
        const m = String(s.rollNumber || '').match(/\d+/);
        if (m) maxRoll = Math.max(maxRoll, parseInt(m[0], 10));
      });
      return res.status(200).json({ success: true, data: { nextRoll: String(maxRoll + 1) } });
    } catch (error) {
      console.error('getNextRollNumber error', error);
      return res.status(500).json({ success: false, message: 'Failed to compute next roll number.' });
    }
  },

  async generateLogin(req, res) {
    try {
      const schoolId = req.user.schoolId || req.user.id;
      const admission = await StudentAdmission.findOne({ _id: req.params.id, school: schoolId });
      if (!admission) return res.status(404).json({ success: false, message: 'Student not found.' });

      const admissionCode = String(admission.admissionNo || '')
        .trim()
        .replace(/[^a-z0-9_-]/gi, '') || 'student';
      const cleanUser = String(admission.username || '')
        .trim()
        .replace(/[^a-zA-Z0-9._-]/g, '');

      let studentUsername = cleanUser || `std${admissionCode}`;
      const existingStudentEmail = await Student.findOne({
        email: `${studentUsername}@school.com`,
        ...(admission.studentUser ? { _id: { $ne: admission.studentUser } } : {}),
      })
        .select('_id')
        .lean();
      if (existingStudentEmail) {
        studentUsername = `std${admissionCode}_${String(admission._id).slice(-4)}`;
      }

      let parentUsername = `parent${admissionCode}`;
      const existingParentEmail = await Parent.findOne({
        email: `${parentUsername}@school.com`,
        ...(admission.parentUser ? { _id: { $ne: admission.parentUser } } : {}),
      })
        .select('_id')
        .lean();
      if (existingParentEmail) {
        parentUsername = `parent${admissionCode}_${String(admission._id).slice(-4)}`;
      }
      const studentEmail = `${studentUsername}@school.com`;
      const parentEmail = `${parentUsername}@school.com`;
      const studentPassword = generatePassword(5);
      const parentPassword = generatePassword(6);

      const hashedStudentPassword = await bcrypt.hash(studentPassword, 10);
      const hashedParentPassword = await bcrypt.hash(parentPassword, 10);

      const studentMatch = {
        school: schoolId,
        $or: [{ email: studentEmail }],
      };
      if (admission.studentUser) studentMatch.$or.push({ _id: admission.studentUser });
      let studentUser = await Student.findOne(studentMatch);
      if (!studentUser) {
        studentUser = await Student.create({
          school: schoolId,
          email: studentEmail,
          name: `${admission.firstName} ${admission.lastName}`,
          password: hashedStudentPassword,
          roll_number: admission.rollNumber || '',
          address: admission.address || '',
          student_class: admission.class,
          gender: admission.gender || '',
          guardian: admission.fatherName || admission.guardianName || '',
          guardian_phone: admission.mobileNumber || '',
          student_image: admission.photo || '',
        });
      } else {
        studentUser.school = schoolId;
        studentUser.email = studentEmail;
        studentUser.name = `${admission.firstName} ${admission.lastName}`.trim();
        studentUser.password = hashedStudentPassword;
        studentUser.roll_number = admission.rollNumber || '';
        studentUser.address = admission.address || '';
        studentUser.student_class = admission.class;
        studentUser.gender = admission.gender || '';
        studentUser.guardian = admission.fatherName || admission.guardianName || '';
        studentUser.guardian_phone = admission.mobileNumber || '';
        studentUser.student_image = admission.photo || '';
        await studentUser.save();
      }

      const parentMatch = {
        school: schoolId,
        $or: [{ email: parentEmail }],
      };
      if (admission.parentUser) parentMatch.$or.push({ _id: admission.parentUser });
      let parentUser = await Parent.findOne(parentMatch);
      if (!parentUser) {
        parentUser = await Parent.create({
          school: schoolId,
          name: admission.fatherName || admission.guardianName || 'Parent',
          email: parentEmail,
          password: hashedParentPassword,
          phone: admission.mobileNumber || '',
          address: admission.address || '',
          children: [studentUser._id],
          relation: admission.fatherName ? 'Father' : 'Guardian',
        });
      } else {
        parentUser.school = schoolId;
        parentUser.name = admission.fatherName || admission.guardianName || 'Parent';
        parentUser.email = parentEmail;
        parentUser.password = hashedParentPassword;
        parentUser.phone = admission.mobileNumber || '';
        parentUser.address = admission.address || '';
        parentUser.relation = admission.fatherName ? 'Father' : 'Guardian';
        if (!(parentUser.children || []).some((childId) => String(childId) === String(studentUser._id))) {
          parentUser.children.push(studentUser._id);
        }
        await parentUser.save();
      }

      await assignPortalRbacRole(
        schoolId,
        studentUser._id,
        studentUser.name,
        studentUser.email,
        'Student',
        'student'
      );
      await assignPortalRbacRole(
        schoolId,
        parentUser._id,
        parentUser.name,
        parentUser.email,
        'Parent',
        'parent'
      );

      // Save references and passwords in admission
      await StudentAdmission.findByIdAndUpdate(admission._id, {
        studentUser: studentUser._id,
        parentUser: parentUser._id,
        studentPassword,
        parentPassword,
      });

      return res.status(200).json({
        success: true,
        message: 'Login credentials generated successfully.',
        loginCredentials: { studentUsername, studentPassword, parentUsername, parentPassword },
      });
    } catch (error) {
      console.error('generateLogin error', error);
      return res.status(500).json({ success: false, message: error.message || 'Failed to generate login.' });
    }
  },

  async changePassword(req, res) {
    try {
      const schoolId = req.user.schoolId || req.user.id;
      const { userType, newPassword } = req.body; // userType: 'student' or 'parent'

      if (!userType || !newPassword) {
        return res.status(400).json({ success: false, message: 'userType and newPassword are required.' });
      }
      if (newPassword.length < 4) {
        return res.status(400).json({ success: false, message: 'Password must be at least 4 characters.' });
      }

      const admission = await StudentAdmission.findOne({ _id: req.params.id, school: schoolId });
      if (!admission) return res.status(404).json({ success: false, message: 'Student not found.' });

      const hashedPassword = await bcrypt.hash(newPassword, 10);

      if (userType === 'student') {
        // Update Student user account
        if (admission.studentUser) {
          await Student.findByIdAndUpdate(admission.studentUser, { password: hashedPassword });
        }
        // Save plain password in admission record
        admission.studentPassword = newPassword;
      } else if (userType === 'parent') {
        // Update Parent user account
        if (admission.parentUser) {
          await Parent.findByIdAndUpdate(admission.parentUser, { password: hashedPassword });
        }
        // Save plain password in admission record
        admission.parentPassword = newPassword;
      } else {
        return res.status(400).json({ success: false, message: 'Invalid userType. Use "student" or "parent".' });
      }

      await admission.save();

      return res.status(200).json({
        success: true,
        message: `${userType === 'student' ? 'Student' : 'Parent'} password changed successfully.`,
      });
    } catch (error) {
      console.error('changePassword error', error);
      return res.status(500).json({ success: false, message: 'Failed to change password.' });
    }
  },

  // ─── BULK DELETE ──────────────────────────────────────────────────────────────

  async bulkDeleteStudents(req, res) {
    try {
      const schoolId = req.user.schoolId || req.user.id;
      const { studentIds } = req.body;

      if (!studentIds || !Array.isArray(studentIds) || studentIds.length === 0) {
        return res.status(400).json({ success: false, message: 'Student IDs are required.' });
      }

      // Delete student admissions
      const result = await StudentAdmission.deleteMany({
        _id: { $in: studentIds },
        school: schoolId,
      });

      // Also delete associated student and parent accounts
      await Student.deleteMany({ studentAdmission: { $in: studentIds } });
      await Parent.deleteMany({ children: { $in: studentIds } });

      return res.status(200).json({
        success: true,
        message: `Successfully deleted ${result.deletedCount} student(s).`,
        deletedCount: result.deletedCount,
      });
    } catch (error) {
      console.error('bulkDeleteStudents error', error);
      return res.status(500).json({ success: false, message: 'Failed to delete students.' });
    }
  },

  // ─── MULTI CLASS STUDENT ──────────────────────────────────────────────────────

  async updateAdditionalClasses(req, res) {
    try {
      const schoolId = req.user.schoolId || req.user.id;
      const { id } = req.params;
      const { additionalClasses } = req.body;

      if (!Array.isArray(additionalClasses)) {
        return res.status(400).json({ success: false, message: 'Additional classes must be an array.' });
      }

      const student = await StudentAdmission.findOneAndUpdate(
        { _id: id, school: schoolId },
        { additionalClasses },
        { new: true }
      ).populate('class additionalClasses');

      if (!student) {
        return res.status(404).json({ success: false, message: 'Student not found.' });
      }

      return res.status(200).json({
        success: true,
        message: 'Additional classes updated successfully.',
        data: student,
      });
    } catch (error) {
      console.error('updateAdditionalClasses error', error);
      return res.status(500).json({ success: false, message: 'Failed to update additional classes.' });
    }
  },

  // ─── DISABLE / ENABLE STUDENT ────────────────────────────────────────────────

  async getDisabledStudents(req, res) {
    try {
      const schoolId = req.user.schoolId || req.user.id;
      const page = Math.max(parseInt(req.query.page || '1', 10), 1);
      const limit = Math.max(parseInt(req.query.limit || '10', 10), 1);
      const skip = (page - 1) * limit;

      const filter = { school: schoolId, isDisabled: true };

      if (req.query.search) {
        const rx = new RegExp(req.query.search.trim(), 'i');
        filter.$or = [
          { firstName: rx },
          { lastName: rx },
          { admissionNo: rx },
          { rollNumber: rx },
          { mobileNumber: rx },
        ];
      }

      if (req.query.class) {
        const classId = toObjectId(req.query.class);
        if (classId) filter.class = classId;
      }

      const allDisabled = await StudentAdmission.find(filter)
        .populate('class', 'class_text class_num')
        .lean();
      const sortedDisabled = sortByRollAsc(allDisabled);
      const total = sortedDisabled.length;
      const data = sortedDisabled.slice(skip, skip + limit);

      return res.status(200).json({
        success: true,
        data,
        pagination: {
          total,
          page,
          limit,
          pages: Math.ceil(total / limit) || 1,
        },
      });
    } catch (error) {
      console.error('getDisabledStudents error', error);
      return res.status(500).json({ success: false, message: 'Failed to fetch disabled students.' });
    }
  },

  async disableStudent(req, res) {
    try {
      const schoolId = req.user.schoolId || req.user.id;
      const { reason } = req.body;

      const student = await StudentAdmission.findOneAndUpdate(
        { _id: req.params.id, school: schoolId, isDisabled: { $ne: true } },
        {
          isDisabled: true,
          disableReason: reason?.trim() || '',
          disabledAt: new Date(),
          status: 'Inactive',
        },
        { new: true }
      ).populate('class', 'class_text class_num');

      if (!student) {
        return res.status(404).json({ success: false, message: 'Student not found or already disabled.' });
      }

      return res.status(200).json({ success: true, message: 'Student disabled successfully.', data: student });
    } catch (error) {
      console.error('disableStudent error', error);
      return res.status(500).json({ success: false, message: 'Failed to disable student.' });
    }
  },

  async enableStudent(req, res) {
    try {
      const schoolId = req.user.schoolId || req.user.id;

      const student = await StudentAdmission.findOneAndUpdate(
        { _id: req.params.id, school: schoolId, isDisabled: true },
        {
          isDisabled: false,
          disableReason: '',
          disabledAt: null,
          status: 'Active',
        },
        { new: true }
      ).populate('class', 'class_text class_num');

      if (!student) {
        return res.status(404).json({ success: false, message: 'Student not found or already active.' });
      }

      return res.status(200).json({ success: true, message: 'Student enabled successfully.', data: student });
    } catch (error) {
      console.error('enableStudent error', error);
      return res.status(500).json({ success: false, message: 'Failed to enable student.' });
    }
  },

  // ─── ONLINE ADMISSION ─────────────────────────────────────────────────────────

  async getOnlineAdmissions(req, res) {
    try {
      const OnlineAdmission = require('../../model/studentInformation/onlineAdmission.model');
      const schoolId = req.user.schoolId || req.user.id;
      const { status = 'Pending', page = 1, limit = 10, search = '' } = req.query;

      const pageNum = Math.max(parseInt(page, 10), 1);
      const limitNum = Math.max(parseInt(limit, 10), 1);
      const skip = (pageNum - 1) * limitNum;

      // Build filter
      const filter = { school: schoolId, status };
      
      if (search) {
        const searchRegex = new RegExp(search.trim(), 'i');
        filter.$or = [
          { firstName: searchRegex },
          { lastName: searchRegex },
          { email: searchRegex },
          { applicationNo: searchRegex },
          { mobileNumber: searchRegex },
        ];
      }

      const [applications, total] = await Promise.all([
        OnlineAdmission.find(filter)
          .populate('classApplied')
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limitNum)
          .lean(),
        OnlineAdmission.countDocuments(filter),
      ]);

      return res.status(200).json({
        success: true,
        applications,
        pagination: {
          total,
          page: pageNum,
          limit: limitNum,
          pages: Math.ceil(total / limitNum),
        },
      });
    } catch (error) {
      console.error('getOnlineAdmissions error', error);
      return res.status(500).json({ success: false, message: 'Failed to fetch applications.' });
    }
  },

  async getOnlineAdmissionById(req, res) {
    try {
      const OnlineAdmission = require('../../model/studentInformation/onlineAdmission.model');
      const schoolId = req.user.schoolId || req.user.id;
      const { id } = req.params;

      const application = await OnlineAdmission.findOne({ _id: id, school: schoolId })
        .populate('classApplied')
        .lean();

      if (!application) {
        return res.status(404).json({ success: false, message: 'Application not found.' });
      }

      return res.status(200).json({
        success: true,
        data: application,
      });
    } catch (error) {
      console.error('getOnlineAdmissionById error', error);
      return res.status(500).json({ success: false, message: 'Failed to fetch application details.' });
    }
  },

  async approveOnlineAdmission(req, res) {
    try {
      const OnlineAdmission = require('../../model/studentInformation/onlineAdmission.model');
      const schoolId = req.user.schoolId || req.user.id;
      const { id } = req.params;

      const application = await OnlineAdmission.findOneAndUpdate(
        { _id: id, school: schoolId, status: 'Pending' },
        { status: 'Approved', approvedAt: new Date() },
        { new: true }
      );

      if (!application) {
        return res.status(404).json({ success: false, message: 'Application not found or already processed.' });
      }

      return res.status(200).json({
        success: true,
        message: 'Application approved successfully.',
        data: application,
      });
    } catch (error) {
      console.error('approveOnlineAdmission error', error);
      return res.status(500).json({ success: false, message: 'Failed to approve application.' });
    }
  },

  async rejectOnlineAdmission(req, res) {
    try {
      const OnlineAdmission = require('../../model/studentInformation/onlineAdmission.model');
      const schoolId = req.user.schoolId || req.user.id;
      const { id } = req.params;
      const { rejectionReason } = req.body;

      const application = await OnlineAdmission.findOneAndUpdate(
        { _id: id, school: schoolId, status: 'Pending' },
        { status: 'Rejected', rejectionReason, rejectedAt: new Date() },
        { new: true }
      );

      if (!application) {
        return res.status(404).json({ success: false, message: 'Application not found or already processed.' });
      }

      return res.status(200).json({
        success: true,
        message: 'Application rejected.',
        data: application,
      });
    } catch (error) {
      console.error('rejectOnlineAdmission error', error);
      return res.status(500).json({ success: false, message: 'Failed to reject application.' });
    }
  },

  async readmitStudent(req, res) {
    try {
      const schoolId = req.user.schoolId || req.user.id;
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: 'Invalid student ID.' });
      }
      const { class: classId, section, admissionSession, rollNumber } = req.body || {};
      const $set = {
        studentStatus: 'CURRENTLY STUDYING',
        status: 'Active',
        isDisabled: false,
        disabledAt: null,
        disableReason: '',
      };
      if (classId && mongoose.Types.ObjectId.isValid(classId)) {
        $set.class = new mongoose.Types.ObjectId(classId);
      }
      if (section !== undefined) $set.section = String(section || '').trim();
      if (admissionSession !== undefined && String(admissionSession).trim()) {
        $set.admissionSession = String(admissionSession).trim();
      }
      if (rollNumber !== undefined) $set.rollNumber = String(rollNumber || '').trim();

      const student = await StudentAdmission.findOneAndUpdate(
        { _id: id, school: schoolId },
        { $set },
        { new: true }
      ).populate('class', 'class_text class_num').lean();

      if (!student) return res.status(404).json({ success: false, message: 'Student not found.' });

      if (student.studentUser) {
        const userPatch = {};
        if ($set.class) userPatch.student_class = $set.class;
        if ($set.rollNumber !== undefined) userPatch.roll_number = $set.rollNumber;
        if (Object.keys(userPatch).length) {
          await Student.findByIdAndUpdate(student.studentUser, { $set: userPatch }).catch(() => {});
        }
      }

      return res.status(200).json({
        success: true,
        message: `${student.firstName || ''} ${student.lastName || ''}`.trim() + ' re-admitted successfully.',
        data: student,
      });
    } catch (error) {
      console.error('readmitStudent error', error);
      return res.status(500).json({ success: false, message: 'Failed to re-admit student.' });
    }
  },
};
