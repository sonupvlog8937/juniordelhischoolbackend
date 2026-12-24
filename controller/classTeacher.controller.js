require("dotenv").config();

const ClassTeacher = require("../model/classTeacher.model");
const Class = require("../model/class.model");
const Teacher = require("../model/role/teacher.model");
const Section = require("../model/section.model");

module.exports = {
    getAllClassTeacher: async (req, res) => {
        try {
            const schoolId = req.user.schoolId;
            const page = Math.max(parseInt(req.query.page || "1", 10), 1);
            const limit = Math.min(Math.max(parseInt(req.query.limit || "10", 10), 1), 100);
            const filter = { school: schoolId };
            if (req.query.status === "Active" || req.query.status === "Inactive") filter.status = req.query.status;
            const [allClassTeacher, total] = await Promise.all([
                ClassTeacher.find(filter)
                .populate('class')
                .populate('sections')
                .populate('teacher')
                .sort({ createdAt: -1 })
                .skip((page - 1) * limit)
                .limit(limit),
                ClassTeacher.countDocuments(filter),
            ]);
            console.log("Fetched class teachers:", allClassTeacher);
            res.status(200).json({
                success: true,
                message: "Success in fetching all Class Teacher assignments",
                data: allClassTeacher,
                pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
            });
        } catch (error) {
            console.log("Error in getAllClassTeacher", error);
            res.status(500).json({ success: false, message: "Server Error in Getting All Class Teacher. Try later" });
        }
    },

    createClassTeacher: async (req, res) => {
        try {
            const schoolId = req.user.schoolId;
            if (!req.body.class || !req.body.teacher) {
                return res.status(400).json({ success: false, message: "Class and teacher are required." });
            }
            const existing = await ClassTeacher.findOne({
                school: schoolId,
                class: req.body.class,
                teacher: req.body.teacher,
                status: "Active",
            });
            if (existing) {
                return res.status(409).json({ success: false, message: "This teacher is already assigned to the selected class." });
            }
            const newClassTeacher = new ClassTeacher({ ...req.body, school: schoolId });
            const savedData = await newClassTeacher.save();
            console.log("Data saved", savedData);
            res.status(200).json({ success: true, data: savedData, message: "Class Teacher Assignment Created Successfully." });
        } catch (error) {
            console.log("ERROR in createClassTeacher", error);
            res.status(500).json({ success: false, message: "Failed Creation of Class Teacher Assignment." });
        }
    },

    getClassTeacherWithId: async (req, res) => {
        try {
            const id = req.params.id;
            const classTeacher = await ClassTeacher.findById(id)
                .populate('class')
                .populate('sections')
                .populate('teacher');
            if (classTeacher) {
                res.status(200).json({ success: true, data: classTeacher });
            } else {
                res.status(404).json({ success: false, message: "Class Teacher data not Available" });
            }
        } catch (error) {
            console.log("Error in getClassTeacherWithId", error);
            res.status(500).json({ success: false, message: "Error in getting Class Teacher Data" });
        }
    },

    updateClassTeacherWithId: async (req, res) => {
        try {
            const id = req.params.id;
            const schoolId = req.user.schoolId;
            const existing = await ClassTeacher.findOne({ _id: id, school: schoolId });
            if (!existing) return res.status(404).json({ success: false, message: "Class Teacher Assignment not found." });
            const nextClass = req.body.class ?? existing.class;
            const nextTeacher = req.body.teacher ?? existing.teacher;
            const duplicate = await ClassTeacher.findOne({
                _id: { $ne: id },
                school: schoolId,
                class: nextClass,
                teacher: nextTeacher,
                status: "Active",
            });
            if (duplicate) return res.status(409).json({ success: false, message: "This teacher is already assigned to the selected class." });
            await ClassTeacher.findOneAndUpdate({ _id: id, school: schoolId }, { $set: { ...req.body } });
            const classTeacherAfterUpdate = await ClassTeacher.findOne({ _id: id, school: schoolId })
                .populate('class')
                .populate('sections')
                .populate('teacher');
            res.status(200).json({ success: true, message: "Class Teacher Assignment Updated", data: classTeacherAfterUpdate });
        } catch (error) {
            console.log("Error in updateClassTeacherWithId", error);
            res.status(500).json({ success: false, message: "Server Error in Update Class Teacher. Try later" });
        }
    },

    deleteClassTeacherWithId: async (req, res) => {
        try {
            const id = req.params.id;
            const schoolId = req.user.schoolId;
            await ClassTeacher.findOneAndDelete({ _id: id, school: schoolId });
            const classTeacherAfterDelete = await ClassTeacher.findOne({ _id: id });
            res.status(200).json({ success: true, message: "Class Teacher Assignment Deleted.", data: classTeacherAfterDelete });
        } catch (error) {
            console.log("Error in deleteClassTeacherWithId", error);
            res.status(500).json({ success: false, message: "Server Error in Deleting Class Teacher. Try later" });
        }
    },

    getClasses: async (req, res) => {
        try {
            const schoolId = req.user.schoolId;
            const allClasses = await Class.find({ school: schoolId }).sort({ class_num: 1 });
            res.status(200).json({ success: true, data: allClasses });
        } catch (error) {
            console.log("Error in getClasses", error);
            res.status(500).json({ success: false, message: "Server Error in Getting Classes. Try later" });
        }
    },

    getTeachers: async (req, res) => {
        try {
            const schoolId = req.user.schoolId;
            
            // Get ALL staff from HumanResource collection (same as Manage Staff page)
            const HumanResource = require('../model/humanResource.model');
            const hrStaffRecords = await HumanResource.find({
                school: schoolId,
                resource: { $in: ['add-staff', 'manage-staff'] }
            }).lean();
            
            console.log('📚 Total HR Staff Records found:', hrStaffRecords.length);
            
            // Filter only teaching staff (same logic as Manage Staff filters)
            const teachingStaff = hrStaffRecords.filter(record => {
                const data = record.data || {};
                const role = (data.staffRole || '').toLowerCase();
                // Include any role that contains "teacher" or specific teaching roles
                return role.includes('teacher') || 
                       role === 'principal' || 
                       role === 'vice principal' ||
                       role === 'hod' ||
                       role === 'academic coordinator';
            });
            
            console.log('📚 Teaching Staff filtered:', teachingStaff.length);
            
            // Format HR staff data like Teacher model (same as Manage Staff display)
            const allTeachers = teachingStaff.map(record => {
                const data = record.data || {};
                return {
                    _id: record._id,
                    name: data.name || `${data.firstName || ''} ${data.lastName || ''}`.trim() || 'Unknown',
                    email: data.email || '',
                    qualification: data.qualification || data.designation || '',
                    gender: data.gender || '',
                    staffRole: data.staffRole || '',
                    department: data.department || '',
                    contactNumber: data.contactNumber || ''
                };
            }).filter(t => t.name && t.name !== 'Unknown')
              .sort((a, b) => a.name.localeCompare(b.name));
            
            console.log('📚 Final formatted teachers:', allTeachers.length, 'teachers');
            if (allTeachers.length > 0) {
                console.log('📚 Sample teachers:', allTeachers.slice(0, 3).map(t => ({
                    name: t.name, 
                    role: t.staffRole,
                    dept: t.department
                })));
            }
            
            res.status(200).json({ success: true, data: allTeachers });
        } catch (error) {
            console.log("❌ Error in getTeachers", error);
            res.status(500).json({ success: false, message: "Server Error in Getting Teachers. Try later" });
        }
    },

    getSections: async (req, res) => {
        try {
            const schoolId = req.user.schoolId;
            const classId = req.query.classId;
            // Fetch all sections for the school (sections are not class-specific in this model)
            const allSections = await Section.find({ school: schoolId }).sort({ position: 1, name: 1 });
            res.status(200).json({ success: true, data: allSections });
        } catch (error) {
            console.log("Error in getSections", error);
            res.status(500).json({ success: false, message: "Server Error in Getting Sections. Try later" });
        }
    }
};