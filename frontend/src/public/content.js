// The ONLY file you edit to change public page text.
// Used by both React (PublicPage.jsx) and the build step (scripts/prerender.mjs).
export const SITE = {
  name: "Junda High School",
  url: "https://jundahighschool.com",
  location: "Shanzu, Mombasa",
  motto: "Strive to Excel",
  phone: "0722 745 241",   // e.g. "07XX XXX XXX"
  email: "jundahighschool83@gmail.com",
  postal: "P.O. Box 87073, Mombasa",  // e.g. "P.O. Box ..., Mombasa"
  map: "https://www.google.com/maps/search/?api=1&query=2PGH%2BJ66+Mombasa",
  facebook: "https://www.facebook.com/JundaHighSchool",
};

// Fill these in. A page with nothing here stays hidden.
const PRINCIPAL = { name: "", message: "" };
const ADMISSIONS = "";  // requirements and how to apply
const FEES = "";        // fee information you want public

const contact = [
  SITE.phone && `Phone: ${SITE.phone}`,
  SITE.email && `Email: ${SITE.email}`,
  SITE.postal && `Address: ${SITE.postal}`,
  `Location: ${SITE.location}, Kenya`,
].filter(Boolean);

export const PAGES = [
  {
    path: "/", nav: "Home",
    title: "Junda High School Shanzu, Mombasa | Official Website",
    description: "Junda High School is a mixed secondary school in Shanzu, Mombasa. Learn about the school, find our contacts and log in to the student portal.",
    heading: "Junda High School, Shanzu",
    sections: [
      { heading: "Welcome to Junda High School, Shanzu", text: ["Junda High School is a mixed secondary school in Shanzu, Mombasa County, serving boys and girls and their families on the Kenyan coast. Our motto, Strive to Excel, guides how we study, how we treat one another and how we prepare for life after school. We believe every learner can make progress with good teaching, steady effort and support from home. Whether you are a parent looking for a high school in Mombasa, a student preparing to join us or a former student keeping in touch, we are glad you are here."] },
      { heading: "Academics at Junda High School", text: ["Good results grow from daily habits. At Junda High School we encourage students to attend every lesson, ask questions, complete assignments and revise early instead of waiting for examinations. Regular assessments help teachers, students and parents see which subjects are going well and where more practice is needed. As secondary education in Kenya moves to Competency-Based Education (CBE), we want our learners to build practical skills, clear communication, critical thinking and confidence alongside subject knowledge. Parents and guardians are welcome to ask the school about subjects, pathways and class requirements."] },
      { heading: "Discipline, values and character", text: ["A school should be a place where young people feel safe, respected and ready to learn. We ask our students to be punctual, honest and responsible, to take care of school property and to respect their teachers and classmates. Discipline is not only about rules. It is about learning to manage time, keep promises and make good choices when no one is watching. These are the values that help a young person in college, at work and in the community."] },
    ],
  },
  {
    path: "/about", nav: "About",
    title: "About Junda High School Shanzu, Mombasa",
    description: "About Junda High School, a mixed secondary school in Shanzu, Mombasa, with the motto Strive to Excel.",
    heading: "About our school",
    sections: [
      { heading: "Who we are", text: ["Junda High School is a mixed secondary school in Shanzu, Mombasa County. We welcome boys and girls and work with their families to help each learner grow in knowledge, character and confidence. Our place on the Kenyan coast makes us part of a lively community, and we want our students to contribute to it with pride."] },
      { heading: "Our motto", text: ["Strive to Excel is a daily reminder that progress comes from effort. To excel does not mean being perfect. It means preparing well, learning from mistakes and doing a little better each time, in class, in conduct and in service to others."] },
      { heading: "What we value", text: ["We value respect, honesty, responsibility, hard work and teamwork. We encourage students to arrive on time, care for one another and ask for help when they need it. These habits support good learning now and prepare young people for college, training and working life."] },
      { heading: "How we support learners", text: ["Students learn best when school and home work together. Regular assessments show where a learner is doing well and where more practice is needed. Through the school portal, families can follow results, report cards, fee statements, timetables and announcements, and they are welcome to contact the school with any concern."] },
    ],
  },
  {
    path: "/principal", nav: "Principal",
    title: "Principal’s Message | Junda High School Shanzu",
    description: "A message from the Principal of Junda High School, Shanzu, Mombasa.",
    heading: "Principal’s message",
    sections: PRINCIPAL.message ? [{ heading: PRINCIPAL.name, text: [PRINCIPAL.message] }] : [],
  },
  {
    path: "/admissions", nav: "Admissions",
    title: "Admissions | Junda High School Shanzu, Mombasa",
    description: "How to apply to Junda High School in Shanzu, Mombasa.",
    heading: "Admissions",
    sections: ADMISSIONS ? [{ heading: "How to apply", text: [ADMISSIONS] }] : [],
  },
  {
    path: "/fees", nav: "Fees",
    title: "School Fees | Junda High School Shanzu",
    description: "Fee information for Junda High School, Shanzu, Mombasa.",
    heading: "School fees",
    sections: FEES ? [{ heading: "Fee information", text: [FEES] }] : [],
  },
  {
    path: "/contact", nav: "Contact",
    title: "Contact Junda High School Shanzu, Mombasa",
    description: "Contacts and location of Junda High School in Shanzu, Mombasa.",
    heading: "Contact us",
    sections: [{ heading: "Reach us", text: contact }],
  },
].filter((p) => p.sections.length);