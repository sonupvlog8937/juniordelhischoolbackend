require("dotenv").config();

const Class = require("../model/class.model");
const Student = require("../model/role/student.model");
const Exam = require("../model/examination.model");
const Period = require("../model/period.model");
const Section = require("../model/section.model");
const Subject = require("../model/subject.model");
module.exports = {

    getAllClass: async(req,res)=>{
         try {
            const schoolId = req.user.schoolId;
            const allClass = await Class.find({school:schoolId})
                .populate("section", "name")
                .populate("asignSubTeach.subject", "subject_name")
                .populate("additionalSubjects", "subject_name")
                .sort({ class_num: 1, class_text: 1 });
            res.status(200).json({success:true, message:"Success in fetching all  Class", data:allClass})
         } catch (error) {
            console.log("Error in getAllClass", error);
            res.status(500).json({success:false, message:"Server Error in Getting All Class. Try later"})
        }

    },
    createClass: async (req, res) => {
        try {
            const schoolId = req.user.schoolId || req.user.id;
            const classText = String(req.body.class_text || "").trim();
            if (!classText) return res.status(400).json({ success:false, message:"Class name is required" });
            if (!req.body.section) return res.status(400).json({ success:false, message:"Section is required" });
            const [section, subjects] = await Promise.all([
                Section.findOne({ _id:req.body.section, school:schoolId }),
                Subject.find({ _id:{ $in: [...(req.body.asignSubTeach || []).map((a) => a.subject), ...(req.body.additionalSubjects || [])].filter(Boolean) }, school:schoolId }).select("_id"),
            ]);
            if (!section) return res.status(400).json({ success:false, message:"Invalid section" });
            const subjectIds = [...new Set([...(req.body.asignSubTeach || []).map((a) => String(a.subject)).filter(Boolean), ...(req.body.additionalSubjects || []).map(String)].filter(Boolean))];
            if (subjectIds.length && subjects.length !== subjectIds.length) return res.status(400).json({ success:false, message:"One or more subjects are invalid" });
            const duplicate = await Class.findOne({ school:schoolId, class_text: { $regex:`^${classText.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}$`, $options:"i" } });
            if (duplicate) return res.status(409).json({ success:false, message:"Class already exists" });
            const newClass = await Class.create({
                ...req.body,
                school:schoolId,
                class_text: classText,
                class_num:Number(req.body.class_num) || 0,
                active:req.body.active !== false,
            });
            const populated = await Class.findById(newClass._id).populate("section","name").populate("asignSubTeach.subject","subject_name").populate("additionalSubjects","subject_name");
            return res.status(200).json({ success:true, data:populated, message:"Class is Created Successfully." });
        } catch (error) {
            return res.status(500).json({ success:false, message:"Failed Creation of Class.", error:error.message });
        }
    },
    getClassWithId: async(req, res)=>{
        console.log("ID CLASS", req.params.id)
        const id = req.params.id;
        Class.findById(id).populate("asignSubTeach.subject").populate("asignSubTeach.teacher").populate("attendee").then(resp=>{
            if(resp){
                res.status(200).json({success:true, data:resp})
            }else {
                res.status(500).json({ success: false, message: "Class data not Available" })
            }
        }).catch(e=>{
            console.log("Error in getClassWithId", e)
            res.status(500).json({ success: false, message: "Error in getting  Class Data" })
        })
    },

    updateClassWithId: async(req, res)=>{
       
        try {
            let id = req.params.id;
            if (req.body.class_text !== undefined) {
                const clean = String(req.body.class_text || "").trim();
                if (!clean) return res.status(400).json({ success:false, message:"Class name is required" });
                req.body.class_text = clean;
                const duplicate = await Class.findOne({ _id:{ $ne:id }, school:req.user.schoolId, class_text:{ $regex:`^${clean.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}$`, $options:"i" } });
                if (duplicate) return res.status(409).json({ success:false, message:"Class already exists" });
            }
            await Class.findOneAndUpdate({_id:id, school:req.user.schoolId},{$set:{...req.body}});
            const ClassAfterUpdate = await Class.findOne({_id:id, school:req.user.schoolId}).populate("section","name").populate("asignSubTeach.subject","subject_name").populate("additionalSubjects","subject_name");
            res.status(200).json({success:true, message:"Class Updated", data:ClassAfterUpdate})
        } catch (error) {
            
            console.log("Error in updateClassWithId", error);
            res.status(500).json({success:false, message:"Server Error in Update Class. Try later"})
        }

    },
    deleteClassWithId: async(req, res)=>{
       
        try {
            let id = req.params.id;
            const schoolId = req.user.schoolId;
            const classStudentCount =(await Student.find({student_class:id,school:schoolId})).length;
            const classExamCount =(await Exam.find({class:id,school:schoolId})).length;
            const classPeriodCount =(await Period.find({class:id,school:schoolId})).length;
            if((classStudentCount===0) && (classExamCount===0) && (classPeriodCount===0)){
                await Class.findOneAndDelete({_id:id,school:schoolId});
                const classAfterDelete = await Class.findOne({_id:id});
                res.status(200).json({success:true, message:"Class Deleted.", data:classAfterDelete})
            }else{
                res.status(500).json({success:false, message:"This class is already in use."})
            }
          
        } catch (error) {
            
            console.log("Error in updateClassWithId", error);
            res.status(500).json({success:false, message:"Server Error in Deleting Class. Try later"})
        }

    },
    createSubTeacher:async(req, res)=>{
        try {
            let id = req.params.id;
            const schoolId = req.user.schoolId;
            const classDetails =await Class.findOne({_id:id,school:schoolId});
            let asignSubTeach = classDetails.asignSubTeach;
            console.log(asignSubTeach)
             asignSubTeach.push({...req.body})
            await Class.findOneAndUpdate({_id:id},{$set:{asignSubTeach}});
            const ClassAfterUpdate =await Class.findOne({_id:id});
            res.status(200).json({success:true, message:"New Subject & Teacher Assigned.", data:ClassAfterUpdate})
        } catch (error) {
            
            console.log("Error in updateClassWithId", error);
            res.status(500).json({success:false, message:"Server Error in Update Class. Try later"})
        }


    },
    updateSubTeacher:async(req, res)=>{
        try {
            let classId = req.params.classId;
            const subTeachId = req.params.subTeachId;
            const classDetails =await Class.findOne({_id:classId});
            let asignSubTeach = classDetails.asignSubTeach;
            asignSubTeach = asignSubTeach.map(item=>{
                if(item._id==subTeachId){
                    // item = {...item, subject:item.subject, teacher:item.teacher}
                    item.subject = req.body.subject;
                    item.teacher = req.body.teacher;
                    console.log(req.body)
                    return item;
                }
                return item
            })
            
            // console.log(asignSubTeach)
            await Class.findOneAndUpdate({_id:classId},{$set:{asignSubTeach}});
            const ClassAfterUpdate =await Class.findOne({_id:classId});
            res.status(200).json({success:true, message:"Subject & Teacher Assignment Updated.", data:ClassAfterUpdate})
        } catch (error) {
            
            console.log("Error in updateClassWithId", error);
            res.status(500).json({success:false, message:"Server Error in Update Class. Try later"})
        }


    },
    deleteSubTeacherWithId:async(req, res)=>{
        try {
            let classId = req.params.classId;
            const subTeachId = req.params.subTeachId;
            const classDetails =await Class.findOne({_id:classId});
            let asignSubTeach = classDetails.asignSubTeach;
            asignSubTeach.forEach((item,i)=>{
                if(item._id==subTeachId){
                    asignSubTeach.splice(i,1)

                }
            })
            
            console.log(asignSubTeach)
            await Class.findOneAndUpdate({_id:classId},{$set:{asignSubTeach}});
            const ClassAfterUpdate =await Class.findOne({_id:classId});
            res.status(200).json({success:true, message:"Subject & Teacher Assignment Cancelled.", data:ClassAfterUpdate})
        } catch (error) {
            
            console.log("Error in updateClassWithId", error);
            res.status(500).json({success:false, message:"Server Error in Update Class. Try later"})
        }


    },
    getAttendeeTeacher: async(req, res)=>{
        try {
            const teacherId = req.user.id;
            const schoolId = req.user.schoolId;
            let attendeeClass = await Class.find({
                school: schoolId,
                $or: [
                    { attendee: teacherId },
                    { "asignSubTeach.teacher": teacherId },
                ],
            })
                .sort({ class_num: 1, class_text: 1 })
                .lean();
            attendeeClass = attendeeClass.map((x) => ({
                class_num: x.class_num,
                class_text: x.class_text,
                classId: x._id,
            }));
            res.status(200).json(attendeeClass);
        } catch (error) {
            console.log("Error in getting attendee", error);
            res.status(500).json({success:false, message:"Server Error in getting  Attendee. Try later"})
        }
    }
}