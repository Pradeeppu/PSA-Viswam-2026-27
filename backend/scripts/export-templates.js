// Writes the Excel templates to ../templates so they can be shared outside the website:
//   NSF answer key template.xlsx               - for NSF admins (Grade 7 sample questions pre-filled)
//   Grade 7 sample test - answer sheet.xlsx   - for entering students' answers, matching that sample key
// Answer sheets for real tests are best downloaded from the site (Answer keys / Upload page),
// because each one is built from its own key.
//
// Usage (from backend/): node scripts/export-templates.js [output folder]
const fs = require('fs');
const path = require('path');
const { answerKeyTemplate, answerSheetTemplate, SAMPLE_QUESTIONS } = require('../templates');

const outDir = path.resolve(process.argv[2] || path.join(__dirname, '..', '..', 'templates'));
fs.mkdirSync(outDir, { recursive: true });

const sampleKey = {
    name: 'Grade 7 sample test',
    class_name: '7',
    questions: SAMPLE_QUESTIONS.map(([code, subject, skill]) => ({ code, subject, skill, correct: ['A'], marks: 1 }))
};

const files = {
    'NSF answer key template.xlsx': answerKeyTemplate(),
    'Grade 7 sample test - answer sheet.xlsx': answerSheetTemplate(sampleKey)
};
for (const [name, buffer] of Object.entries(files)) {
    fs.writeFileSync(path.join(outDir, name), buffer);
    console.log('Wrote', path.join(outDir, name));
}
