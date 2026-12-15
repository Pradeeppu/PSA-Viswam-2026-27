// Writes the Excel templates to ../templates so they can be shared outside the website:
//   NSF answer key template.xlsx               - for NSF admins (a sheet per grade, Grade 7 sample questions pre-filled)
//   Grade 7 sample test - answer sheet.xlsx   - for entering students' answers, a sheet per grade, matching that sample key
// Answer sheets for real tests are best downloaded from the site (Answer keys / Upload page),
// because each one is built from its own key.
//
// Usage (from backend/): node scripts/export-templates.js [output folder]
const fs = require('fs');
const path = require('path');
const { answerKeyTemplate, answerSheetTemplate, SAMPLE_QUESTIONS } = require('../templates');

const outDir = path.resolve(process.argv[2] || path.join(__dirname, '..', '..', 'templates'));
fs.mkdirSync(outDir, { recursive: true });

// Grades 6, 7 and 8, each on its own sheet like the answer key template (all with the Grade 7 sample questions)
const sampleKey = {
    name: 'Sample test (grades 6-8)',
    class_name: '',
    questions: ['6', '7', '8'].flatMap(grade => SAMPLE_QUESTIONS.map(([code, subject, skill]) => ({ grade, code, subject, skill, correct: ['A'], marks: 1 })))
};

const files = {
    'NSF answer key template.xlsx': answerKeyTemplate(),
    'Grade 7 sample test - answer sheet.xlsx': answerSheetTemplate(sampleKey)
};
for (const [name, buffer] of Object.entries(files)) {
    fs.writeFileSync(path.join(outDir, name), buffer);
    console.log('Wrote', path.join(outDir, name));
}
