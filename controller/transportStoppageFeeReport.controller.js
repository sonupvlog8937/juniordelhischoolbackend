const School = require("../model/role/school.model");
const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const { sortByRollAsc } = require("../utils/studentRollSort");
const FeeTerm = require("../model/studentFee/feeTerm.model");
const FeeCollection = require("../model/feeCollections/feeCollection.model");
const FeeAdjustment = require("../model/studentFee/feeAdjustment.model");
const TransportResource = require("../model/transportResource.model");

const resolveSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

const matchesStudentStatus = (rawStatus, selectedStatus) => {
  if (!selectedStatus || String(selectedStatus).toUpperCase() === "ALL") return true;
  const normalized = String(rawStatus || "").trim().toUpperCase().replace(/\s+/g, " ");
  const target = String(selectedStatus || "").trim().toUpperCase().replace(/\s+/g, " ");
  if (target === "CURRENTLY STUDYING" || target === "CURRENTLYSTUDYING") {
    return (
      !normalized ||
      normalized === "CURRENTLY STUDYING" ||
      normalized === "ACTIVE" ||
      (!normalized.includes("DROP") && !normalized.includes("GRAD") && !normalized.includes("PASS"))
    );
  }
  if (target === "DROPOUT") return normalized.includes("DROP");
  if (target === "PASSOUT" || target === "GRADUATED") return normalized.includes("GRAD") || normalized.includes("PASS");
  return normalized === target;
};

const getTransportStoppageFeeFilters = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const [
      schoolDoc,
      classes,
      sectionDocs,
      admSections,
      routeDocs,
      stoppageDocs,
      feeTerms,
      admStatuses,
    ] = await Promise.all([
      School.findById(school).select("school_name address phone email school_image").lean(),
      ClassModel.find({ school }).select("_id class_text class_num").sort({ class_num: 1, class_text: 1 }).lean(),
      Section.find({ school, active: { $ne: false } }).select("name").sort({ position: 1, name: 1 }).lean(),
      StudentAdmission.distinct("section", { school, section: { $nin: ["", null] } }),
      TransportResource.find({ school, resource: "routes" }).sort({ createdAt: 1 }).lean(),
      TransportResource.find({ school, resource: "stoppage" }).sort({ createdAt: 1 }).lean(),
      FeeTerm.find({ school, status: { $ne: "Inactive" } }).select("name").sort({ order: 1, name: 1 }).lean(),
      StudentAdmission.distinct("studentStatus", { school, studentStatus: { $nin: ["", null] } }),
    ]);

    const sections = [
      ...new Set([
        ...sectionDocs.map((s) => String(s.name || "").trim()).filter(Boolean),
        ...admSections.map((s) => String(s || "").trim()).filter(Boolean),
      ]),
    ].sort((a, b) => a.localeCompare(b));

    const routes = routeDocs
      .filter((r) => (r.status || r.data?.status || "Active") === "Active")
      .map((r) => ({
        _id: String(r._id),
        routeName: String(r.data?.routeName || r.data?.name || "").trim(),
      }))
      .filter((r) => r.routeName);

    const stoppages = stoppageDocs
      .filter((s) => (s.status || s.data?.status || "Active") === "Active")
      .map((s) => {
        const name = String(s.data?.stoppageName || "").trim();
        const fare = Number(s.data?.farePerStudent ?? 0) || 0;
        return {
          _id: String(s._id),
          routeId: String(s.data?.routeId || ""),
          routeName: String(s.data?.routeName || "").trim(),
          stoppageName: name,
          farePerStudent: fare,
          label: name ? `${name} (${fare})` : "",
        };
      })
      .filter((s) => s.stoppageName);

    const terms = [...new Set(feeTerms.map((t) => String(t.name || "").trim()).filter(Boolean))];

    const statusSet = new Set(["CURRENTLY STUDYING"]);
    for (const st of admStatuses || []) {
      const val = String(st || "").trim().toUpperCase();
      if (val) statusSet.add(val);
    }

    return res.json({
      success: true,
      data: {
        schoolInfo: schoolDoc || {},
        classes: classes.map((c) => ({ _id: String(c._id), label: c.class_text })),
        sections,
        routes,
        stoppages,
        terms,
        studentStatuses: ["CURRENTLY STUDYING", "DROPOUT", "PASSOUT"],
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load transport stoppage fee filters",
      error: error.message,
    });
  }
};

const getTransportStoppageFeeReport = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const classId = String(req.query?.classId || "").trim();
    const section = String(req.query?.section || "").trim();
    const routeId = String(req.query?.routeId || "").trim();
    const stoppageId = String(req.query?.stoppageId || "").trim();
    const term = String(req.query?.term || "").trim();
    const studentStatus = String(req.query?.studentStatus || "CURRENTLY STUDYING").trim();
    const vehicleOrRouteSearch = String(req.query?.vehicleOrRoute || "").trim().toLowerCase();

    const studentQuery = { school };
    if (classId) studentQuery.class = classId;
    if (section) studentQuery.section = section;

    const [
      schoolDoc,
      students,
      assignDocs,
      routeDocs,
      stoppageDocs,
      vehicleDocs,
      feeTerms,
    ] = await Promise.all([
      School.findById(school).select("school_name address phone email school_image").lean(),
      StudentAdmission.find(studentQuery)
        .populate("class", "class_text")
        .lean(),
      TransportResource.find({ school, resource: "assign-student" }).lean(),
      TransportResource.find({ school, resource: "routes" }).lean(),
      TransportResource.find({ school, resource: "stoppage" }).lean(),
      TransportResource.find({ school, resource: "vehicles" }).lean(),
      FeeTerm.find({ school, status: { $ne: "Inactive" } }).select("name").sort({ order: 1, name: 1 }).lean(),
    ]);

    const routeMap = new Map(
      routeDocs.map((r) => [String(r._id), String(r.data?.routeName || r.data?.name || "").trim()])
    );

    const stoppageMap = new Map(
      stoppageDocs.map((s) => [
        String(s._id),
        {
          routeId: String(s.data?.routeId || ""),
          routeName: String(s.data?.routeName || "").trim(),
          stoppageName: String(s.data?.stoppageName || "").trim(),
          farePerStudent: Number(s.data?.farePerStudent ?? 0) || 0,
        },
      ])
    );

    const vehicleByRoute = new Map();
    for (const v of vehicleDocs) {
      const rId = String(v.data?.routeId || "").trim();
      const vNo = String(v.data?.vehicleNo || "").trim();
      if (rId && vNo) {
        vehicleByRoute.set(
          rId,
          vehicleByRoute.has(rId) ? `${vehicleByRoute.get(rId)}, ${vNo}` : vNo
        );
      }
    }

    const assignmentByStudent = new Map();
    for (const doc of assignDocs) {
      const d = doc.data || {};
      const sid = String(d.studentId || "").trim();
      if (!sid) continue;

      const stopMeta = stoppageMap.get(String(d.stoppageId || ""));
      const effectiveRouteId = String(d.routeId || stopMeta?.routeId || "").trim();
      const effectiveRouteName = String(
        d.routeName || stopMeta?.routeName || routeMap.get(effectiveRouteId) || ""
      ).trim();
      const effectiveStoppageId = String(d.stoppageId || "").trim();
      const farePerStudent = Number(d.farePerStudent ?? stopMeta?.farePerStudent ?? 0) || 0;
      const stopLabel =
        String(d.label || "").trim() ||
        (d.stoppageName
          ? `${d.stoppageName} (${farePerStudent})`
          : stopMeta?.stoppageName
          ? `${stopMeta.stoppageName} (${farePerStudent})`
          : "-");
      const vehicleNo = vehicleByRoute.get(effectiveRouteId) || "";

      assignmentByStudent.set(sid, {
        routeId: effectiveRouteId,
        routeName: effectiveRouteName,
        stoppageId: effectiveStoppageId,
        stoppageName: stopLabel,
        farePerStudent,
        vehicleNo,
      });
    }

    const matchedStudents = students.filter((st) => {
      if (!matchesStudentStatus(st.studentStatus, studentStatus)) return false;
      const assign = assignmentByStudent.get(String(st._id));
      if (!assign) return false;
      if (routeId && assign.routeId !== routeId) return false;
      if (stoppageId && assign.stoppageId !== stoppageId) return false;
      if (vehicleOrRouteSearch) {
        const hay = `${assign.vehicleNo} ${assign.routeName} ${assign.stoppageName}`.toLowerCase();
        if (!hay.includes(vehicleOrRouteSearch)) return false;
      }
      return true;
    });

    const studentIds = matchedStudents.map((s) => s._id);

    const [feeCollections, adjustments] = await Promise.all([
      studentIds.length
        ? FeeCollection.find({ school, student: { $in: studentIds } })
            .select("student feeGroup feeCode amount paidAmount discountAmount balance")
            .lean()
        : [],
      studentIds.length
        ? FeeAdjustment.find({ school, status: "Approved", studentId: { $in: studentIds } })
            .select("studentId amount adjustmentType feeType reason")
            .lean()
        : [],
    ]);

    const fcMap = new Map();
    const termLower = term.toLowerCase();

    for (const fc of feeCollections) {
      const group = String(fc.feeGroup || "").toLowerCase();
      const code = String(fc.feeCode || "").toLowerCase();
      if (!group.includes("transport") && !code.includes("transport")) continue;
      if (termLower && !code.includes(termLower)) continue;

      const sid = String(fc.student);
      if (!fcMap.has(sid)) {
        fcMap.set(sid, { count: 0, totalFee: 0, paidAmount: 0 });
      }
      const entry = fcMap.get(sid);
      entry.count += 1;
      entry.totalFee += Number(fc.amount || 0);
      entry.paidAmount += Number(fc.paidAmount || 0);
    }

    const adjMap = new Map();
    for (const adj of adjustments) {
      const sid = String(adj.studentId);
      const signed =
        adj.adjustmentType === "Credit" ? -Number(adj.amount || 0) : Number(adj.amount || 0);
      adjMap.set(sid, (adjMap.get(sid) || 0) + signed);
    }

    const allTermNames = feeTerms.map((t) => String(t.name || "").trim()).filter(Boolean);
    const termCountMultiplier = term ? 1 : Math.max(1, allTermNames.length);

    const rows = matchedStudents.map((st) => {
      const sid = String(st._id);
      const assign = assignmentByStudent.get(sid);
      const fcEntry = fcMap.get(sid);

      const totalFee =
        fcEntry && fcEntry.count > 0
          ? fcEntry.totalFee
          : Number((assign.farePerStudent * termCountMultiplier).toFixed(2));
      const adjustment = adjMap.get(sid) || 0;
      const payableAmount = totalFee + adjustment;
      const paidAmount = fcEntry ? fcEntry.paidAmount : 0;
      const balanceAmount = Math.max(0, payableAmount - paidAmount);

      return {
        _id: sid,
        studentId: sid,
        username: st.username || "-",
        name: [st.firstName, st.lastName].filter(Boolean).join(" ").trim() || "-",
        className: st.class?.class_text || "-",
        section: st.section || "-",
        rollNo: st.rollNumber || "-",
        admNo: st.admissionNo || "-",
        contactNo: st.mobileNumber || st.smsNumber || st.whatsappNumber || "-",
        fatherName: st.fatherName || st.guardianName || "-",
        stoppageName: assign.stoppageName || "-",
        vehicleNo: assign.vehicleNo || "",
        totalFee,
        adjustment,
        payableAmount,
        paidAmount,
        balanceAmount,
      };
    });

    return res.json({
      success: true,
      data: sortByRollAsc(rows),
      termLabel: term || allTermNames.join(", "),
      schoolInfo: schoolDoc || {},
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load transport stoppage fee report",
      error: error.message,
    });
  }
};

module.exports = {
  getTransportStoppageFeeFilters,
  getTransportStoppageFeeReport,
};
