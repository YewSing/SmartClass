/**
 * Makes the SmartClass UAT Google Form.
 * 1. Open https://script.google.com, make a new project and paste this whole file over what is there.
 * 2. Press Run and allow access. The form is created in your Google Drive.
 * 3. The two links (edit, and the one to share) are in the Execution log.
 * Running it again makes a second form. The task IDs match Table 7.2.4 in the report.
 */
const STUDENT_TASKS = [
  "UAT-02: Open a notification and change the notification settings",
  "UAT-03: Join the live class, ask a question, vote and press I don't understand",
  "UAT-06: Take the graded quiz and submit",
  "UAT-08: Play the live game quiz",
  "UAT-10: Open Insights for a course",
  "UAT-11: Sign in with your SPeCTRUM account and open your profile",
  "UAT-12: Read the consent notice, take the selfies and the matric card photo",
  "UAT-14: Walk past the camera while the class is open",
  "UAT-16: A student who wasn't recognised flags it; the lecturer confirms or rejects the flag",
  "UAT-18: Open My Attendance for a course",
  "UAT-19: Ask the AI assistant two questions about WIF3001 and open a source, then ask one unrelated question",
  "UAT-20: Make a summary, flashcards and practice questions for one topic",
  "UAT-21: After the quiz results are released, open From your quizzes and ask why one answer was wrong",
  "UAT-23: Withdraw consent for face data",
]

const LECTURER_TASKS = [
  "UAT-01: Read the dashboard and post an announcement",
  "UAT-04: Moderate questions, run a poll and open the summary",
  "UAT-05: Draft a quiz with AI, edit it and publish",
  "UAT-07: Review the AI grades and release the results",
  "UAT-08: Play the live game quiz",
  "UAT-09: Open class analytics and follow up an at-risk alert",
  "UAT-11: Sign in with your SPeCTRUM account and open your profile",
  "UAT-13: Open Face verification, compare a waiting student's selfies with the card, and approve or reject",
  "UAT-15: Open the class, watch students appear, then close it",
  "UAT-16: A student who wasn't recognised flags it; the lecturer confirms or rejects the flag",
  "UAT-17: Change one student's status, then export the attendance as CSV and PDF",
  "UAT-22: Ask your own materials a question, then open Before next class",
]

const STUDENT_STATEMENTS = [
  'The app was easy to use without help.',
  'Enrolling my face was easy to follow.',
  'I understood what happens to my photos and face data.',
  'I trust the attendance the system recorded for me.',
  'The AI assistant\'s answers were useful for studying.',
  'The sources under the answers helped me trust them.',
  'Asking questions and voting in the live class was easy.',
  'The quizzes and the help after them showed me what to study again.',
  'The app was fast enough.',
  'I would use SmartClass in my real classes.',
]

const LECTURER_STATEMENTS = [
  'The app was easy to use without help.',
  'Opening, watching and closing a class was easy.',
  'I trust the attendance the system recorded.',
  'Correcting attendance and handling flags was easy.',
  'The live class tools helped me see what students understood.',
  'Making and grading a quiz with AI would save me time.',
  'The analytics and Before next class showed me what to follow up.',
  'The app was fast enough.',
  'I would use SmartClass in my real classes.',
]

function makeForm() {
  const form = FormApp.create('SmartClass user acceptance test')
  form.setDescription('Thank you for testing SmartClass, our final-year project at Universiti Malaya. '
    + 'This takes about 5 minutes. We don\'t ask for your name, and the results are used only in our project report. '
    + 'Please answer honestly: problems help us as much as praise.')
  form.setCollectEmail(false)
  form.setProgressBar(true)

  // Page 1: consent. "No" ends the form.
  const consent = form.addMultipleChoiceItem().setRequired(true)
    .setTitle('I have read the information sheet and agree that my answers are used in the project report.')

  // Page 2: role, which decides the next page
  const rolePage = form.addPageBreakItem().setTitle('About you')
  const role = form.addMultipleChoiceItem().setTitle('Which part did you play in the test?').setRequired(true)

  // A page's setGoToPage says where people go after the page BEFORE it
  const studentPage = form.addPageBreakItem().setTitle('Student tasks')
  addQuestions(form, STUDENT_TASKS, STUDENT_STATEMENTS)

  const lecturerPage = form.addPageBreakItem().setTitle('Lecturer tasks')
  addQuestions(form, LECTURER_TASKS, LECTURER_STATEMENTS)

  const lastPage = form.addPageBreakItem().setTitle('Your comments')
  lecturerPage.setGoToPage(lastPage) // students skip the lecturer page
  form.addScaleItem().setTitle('Overall, how satisfied are you with SmartClass?')
    .setBounds(1, 5).setLabels('Very unsatisfied', 'Very satisfied').setRequired(true)
  form.addParagraphTextItem().setTitle('What did you like most?')
  form.addParagraphTextItem().setTitle('What was confusing, slow or not working?')
  form.addParagraphTextItem().setTitle('What should we add or change?')

  consent.setChoices([
    consent.createChoice('Yes, I agree', rolePage),
    consent.createChoice('No', FormApp.PageNavigationType.SUBMIT),
  ])
  role.setChoices([
    role.createChoice('Student', studentPage),
    role.createChoice('Lecturer', lecturerPage),
  ])

  Logger.log('Edit it here:  ' + form.getEditUrl())
  Logger.log('Share this:    ' + form.getPublishedUrl())
}

function addQuestions(form, tasks, statements) {
  form.addGridItem().setTitle('How did each task go?').setRows(tasks)
    .setColumns(['Done easily', 'Done with difficulty', 'Could not finish', 'Did not try']).setRequired(true)
  form.addGridItem().setTitle('How much do you agree? (1 = strongly disagree, 5 = strongly agree)').setRows(statements)
    .setColumns(['1', '2', '3', '4', '5', 'Did not use']).setRequired(true)
}
