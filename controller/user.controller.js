require("dotenv").config();
const formidable = require("formidable");
const bcrypt = require("bcryptjs")
const jwt = require('jsonwebtoken');
const { uploadToCloudinary } = require("../utils/cloudinaryUpload");

const jwtSecret = process.env.JWTSECRET;

const User = require("../model/user.model");
module.exports = {

    getAllUsers: async(req,res)=>{
         try {
            const users= await User.find();
            res.status(200).json({success:true, message:"Success in fetching all  users", data:users})
         } catch (error) {
            console.log("Error in getAllUsers", error);
            res.status(500).json({success:false, message:"Server Error in Getting All Users. Try later"})
        }

    },
    register: async (req, res) => {
        const form = new formidable.IncomingForm();
        form.parse(req, async (err, fields, files) => {
            if (err) {
                return res.status(400).json({ success: false, message: "Invalid form data." });
            }
            try {
                const emailVal = Array.isArray(fields.email) ? fields.email[0] : fields.email;
                const resp = await User.find({ email: emailVal });
                if (resp.length > 0) {
                    return res.status(409).json({ success: false, message: "Email Already Exist!" });
                }

                const photo = Array.isArray(files.image) ? files.image[0] : files.image;
                let imageUrl = "";
                if (photo?.filepath) {
                    imageUrl = await uploadToCloudinary(photo.filepath, "users", "image");
                }

                const getField = (name) => (Array.isArray(fields[name]) ? fields[name][0] : fields[name]);
                const salt = bcrypt.genSaltSync(10);
                const hashPassword = bcrypt.hashSync(String(getField("password") || ""), salt);

                const newUser = new User({
                    email: emailVal,
                    name: getField("username"),
                    password: hashPassword,
                    country: getField("country"),
                    image_url: imageUrl,
                    eye_color: getField("eye_color"),
                    hair_color: getField("hair_color"),
                    height: getField("height"),
                    weight: getField("weight") || getField("height"),
                    age: getField("age"),
                    gender: getField("gender"),
                });

                const savedData = await newUser.save();
                return res.status(200).json({ success: true, data: savedData, message: "User is Registered Successfully." });
            } catch (e) {
                console.error("ERROR in Register", e);
                return res.status(500).json({ success: false, message: e.message || "Failed Registration." });
            }
        });
    },
    login: async (req, res) => {
        User.find({ email: req.body.email }).then(resp => {
            if (resp.length > 0) {
                const isAuth = bcrypt.compareSync(req.body.password, resp[0].password);
                if (isAuth) {   
                    const token = jwt.sign(
                        {
                            id: resp[0]._id,
                            username: resp[0].username,
                            image_url: resp[0].image_url,
                            role: resp[0].role
                        }, jwtSecret );

                       res.header("Authorization", token);

                   res.status(200).json({ success: true, message: "Success Login",  user: { id: resp[0]._id, username: resp[0].username, image_url: resp[0].image_url, role: resp[0].role } })
                }else {
                    res.status(401).json({ success: false, message: "Password doesn't match." })
                }

            } else {
                res.status(401).json({ success: false, message: "Email not registerd." })
            }
        })
    },
    getUserWithId: async(req, res)=>{
        const id = req.user.id;
        User.findById(id).then(resp=>{
            if(resp){
                res.status(200).json({success:true, data:resp})
            }else {
                res.status(500).json({ success: false, message: "User data not Available" })
            }
        }).catch(e=>{
            console.log("Error in getUserWithId", e)
            res.status(500).json({ success: false, message: "Error in getting  User Data" })
        })
    },

    updateUserWithId: async(req, res)=>{
       
        try {
            let id = req.user.id;
            console.log(req.body)
            await User.findOneAndUpdate({_id:id},{$set:{...req.body.values}});
            const userAfterUpdate =await User.findOne({_id:id});
            res.status(200).json({success:true, message:"User Updated", data:userAfterUpdate})
        } catch (error) {
            
            console.log("Error in updateUserWithId", error);
            res.status(500).json({success:false, message:"Server Error in Update User. Try later"})
        }

    },
    signOut:async(req, res)=>{
       

        try {
            res.header("Authorization",  "");
            res.status(200).json({success:true, message:"User Signed Out  Successfully."})
        } catch (error) {
            console.log("Error in Sign out", error);
            res.status(500).json({success:false, message:"Server Error in Signing Out. Try later"})
        }
    },
    isUserLoggedIn: async(req,  res)=>{
        try {
            let token = req.header("Authorization");
            if(token){
                var decoded = jwt.verify(token, jwtSecret);
                console.log(decoded)
                if(decoded){
                    res.status(200).json({success:true,  data:decoded, message:"User is a logged in One"})
                }else{
                    res.status(401).json({success:false, message:"You are not Authorized."})
                }
            }else{
                res.status(401).json({success:false, message:"You are not Authorized."})
            }
        } catch (error) {
            console.log("Error in isUserLoggedIn", error);
            res.status(500).json({success:false, message:"Server Error in User Logged in check. Try later"})
        }
    },
    isUserAdmin: async(req,  res)=>{
        try {
            let token = req.header("Authorization");
            if(token){
                var decoded = jwt.verify(token, jwtSecret);
                if(decoded){
                    if(decoded.role=="ADMIN"){
                        res.status(200).json({success:true, message:"User is a Admin."})
                    }else{
                        res.status(401).json({success:false, message:"You are not Authorized Admin."})
                    }
                 
                }else{
                    res.status(401).json({success:false, message:"You are not Authorized."})
                }
            }else{
                res.status(401).json({success:false, message:"You are not Authorized."})
            }
        } catch (error) {
            console.log("Error in isUserLoggedIn", error);
            res.status(500).json({success:false, message:"Server Error in User Logged in check. Try later"})
        }
    }
}