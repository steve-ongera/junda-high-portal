// Shared wording and rules for CBC classes (Playgroup to Grade 12).
export const EDUCATION_LEVELS = [
  { value: "PRE", label: "Pre-Primary (Playgroup - PP2)", short: "Pre-Primary" },
  { value: "LP", label: "Lower Primary (Grade 1-3)", short: "Lower Primary" },
  { value: "UP", label: "Upper Primary (Grade 4-6)", short: "Upper Primary" },
  { value: "JSS", label: "Junior School (Grade 7-9)", short: "Junior" },
  { value: "SSS", label: "Senior School (Grade 10-12)", short: "Senior" },
];

export const levelShort = (value) => EDUCATION_LEVELS.find((l) => l.value === value)?.short || value;

export const isCbc = (classroom) => classroom?.curriculum_type === "CBC";
export const isPrePrimary = (classroom) => isCbc(classroom) && classroom.education_level === "PRE";

// "EE1", "E.E", "ME" -> the level it belongs to
const family = (grade) => String(grade || "").replace(/[^a-z]/gi, "").slice(0, 2).toUpperCase();

const LEVEL_NAMES = {
  EE: "Exceeding Expectation", ME: "Meeting Expectation",
  AE: "Approaching Expectation", BE: "Below Expectation",
};

export const levelLabel = (grade) => {
  if (!grade) return "-";
  const name = LEVEL_NAMES[family(grade)];
  return name ? `${grade} (${name})` : grade;
};

export const cbcSubjectRemark = (grade) => ({
  EE: "Excellent. Goes beyond what is expected.",
  ME: "Good. Has achieved what is expected.",
  AE: "Making progress. Needs more practice and support.",
  BE: "Needs close support to achieve what is expected.",
}[family(grade)] || "Keep encouraging the learner.");

export const cbcTeacherRemark = (name, grade) => {
  if (!grade) return `No assessment has been recorded for ${name} this term.`;
  return {
    EE: `${name} has shown outstanding ability this term and should be encouraged to keep exploring.`,
    ME: `${name} is meeting the expectations for this level. Keep up the good work.`,
    AE: `${name} is making progress and will benefit from more practice and support.`,
    BE: `${name} needs close support from teachers and parents to build the expected skills.`,
  }[family(grade)] || `${name} is encouraged to keep working well.`;
};

export const cbcPrincipalRemark = (name) =>
  `The school encourages ${name} to keep growing in every learning area, with support from teachers and parents.`;