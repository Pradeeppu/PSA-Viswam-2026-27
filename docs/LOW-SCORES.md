# When scores are very low

How the school report card presents a school where no student scores above 25%, and the risks to check before such a report goes out.

The sample data for every case below is in [samples/low-scores](../samples/low-scores). You can upload it and see each report card yourself.

## The short answer

- **The real score is always shown.** A school that averages 19% sees 19% on the first page, with its median and its highest score. Nothing is raised, curved or hidden. Principals and funders can check every number against the answer sheets. One inflated figure would cost NSF more trust than any low score.
- **The report explains what a low score means.** Each question has 4 options, so a student who picks at random gets about **25%**. When a school's average is near or below that level, the report says so in plain words. It presents the results as a **baseline**: the point that the next test measures growth from.
- **It only praises or warns about what the data clearly shows.** At guessing level, a question can reach 35–40% correct by luck. The report only calls a question a *strength*, or a wrong answer a *shared misunderstanding*, when it is further above guessing than luck would take it.
- **Very low scores are often a data problem, not a learning problem.** A wrong answer key, answers typed one column out of place, unfinished papers and copied sheets all produce "average around 20%, every student Beginning". The admin sees **data checks** for these before approving. An upload with a data warning can only be approved after the admin confirms the data is right, and that confirmation is recorded with the upload.

## Why 25% matters

| Average score | What it means |
|---|---|
| Around 25% | What picking answers at random gives. The test cannot yet tell what these students know. |
| Clearly below 25% | Worse than guessing. Random guessing almost never produces this. It means many students choose the same wrong answers (a shared gap), or the key or answer sheet does not match the paper. |
| 25–35% | Some real knowledge, but near the floor of the test. |

### When a question is clearly above guessing

The threshold depends on how many students took the test. With fewer students, luck moves percentages more.

| Students who took the test | A question counts as a **strength** at | A wrong answer counts as a **shared misunderstanding** when chosen by at least |
|---|---|---|
| 10 | 59% | 66% |
| 20 | 49% | 54% |
| 40 | 42% | 46% |
| 100 | 36% | 38% |
| 200 | 33% | 34% |

How these are calculated:
- **Strength:** guessing level (25%) plus 2.5 standard errors. Pure guessing reaches that by luck less than 1 time in 100.
- **Misunderstanding:** 3 standard errors, and at least 30%. It is stricter because telling teachers about a misconception that isn't there costs more than missing one.

## Six worst cases we tested

Every case is 40 students in two sections, on the 60-question test (20 Math, 20 Science, 20 English). Every student's subject score is at most 25%, except a few of the one-letter sheets in F. A normal school is included for comparison.

| | Case | What really happened | Average | What the admin sees before approving | What the report card says |
|---|---|---|---|---|---|
| A | Real, very low learning | Students know a few basic skills and fall for the same tempting wrong answer elsewhere | 21% | Check the key: most students chose the same "wrong" answer in 49 questions. Below guessing. | Baseline. 6 questions answered correctly by at least half the students, such as M1 (85%). Gaps in the basics across much of the paper. |
| B | Guessing | Students could not read or follow the paper | 19% | The answers look like guessing. Below guessing. | Baseline. No question clearly above guessing yet. The strengths box becomes "Closest to secure". No invented misunderstandings. |
| C | Wrong answer key | Students did well, but the key was for another version of the paper | 21% | Check the key: same "wrong" answer in many questions (each one listed). Below guessing. | **Would be wrong if sent.** It reads like case A. Stopped by the warnings. |
| D | Answers shifted one column | Students did well, but every answer was typed one question to the right | 21% | Answers may be one column out of place: moving them back raises the average from 21% to 48%. | **Would be wrong if sent.** Stopped by the warnings. |
| E | Unfinished papers | Students answered the first few questions well, then ran out of time (or pages were not typed in) | 18% | 76% of answers are blank, mostly at the end of each section. Of the answered questions, 72% were right. | The average is low mainly because questions were left unanswered; 72% of answered questions were right. Helping students finish the paper is a good first step. |
| F | Copied or patterned sheets | Some sheets are all one letter; a group of sheets are identical | 15% | 30 sheets are exact copies of another sheet (roll numbers listed). 10 sheets are nearly all one letter. | **Would be misleading.** Check the papers first. |
| N | Normal school | A typical spread of results | 65% | Nothing | The usual report: strengths, focus areas, subjects. |

**What this shows:** for cases C, D and F the data is wrong, not the students. No wording in the report card can fix that. The safeguard is the check before approval.

## Risks to identify in advance

| # | Risk | How likely | Harm if missed | How the app catches it | What to do |
|---|---|---|---|---|---|
| 1 | **Wrong answer key**: a key for another version or set of the paper, or a typo in the key | Medium: tests often have sets A and B | Severe: every school on that test gets a false report | "Check the answer key" warning lists each question where at least half the students chose the same "wrong" answer. Approval needs confirmation. | Compare the listed questions with the question paper. Fix the key and ask for the sheet to be uploaded again. If the same questions are flagged in several schools, the key is almost certainly wrong. |
| 2 | **Answers typed in the wrong column** | Medium with hand entry | Severe for that school | "One column out of place" warning, with the average before and after moving the answers | Compare 2–3 rows with the paper. Reject and re-upload. |
| 3 | **Unfinished papers or missing pages** | Medium: time limits, papers on several pages | Average far too low; the school is blamed for a timing problem | "Blank answers" warning, and the report gives the share right among answered questions | Ask the school whether the time was enough, and whether every page was typed in. |
| 4 | **Copying, or a row copied while typing** | Low to medium | Misleading averages and question statistics | "Exact copies" and "nearly all one letter" warnings, with roll numbers. Sheets with all answers right are never flagged. | Check those papers. Remove or correct the rows and re-upload. |
| 5 | **Students guessing** (language of the paper, reading level, unclear instructions) | Medium in early-grade or new schools | The report would claim strengths and misconceptions that are only noise | "Looks like guessing" warning. The report does not call anything a strength or misunderstanding unless it is clearly above guessing. | Check how the test was given: language, time, instructions. Consider reading the paper aloud or using the school's medium of instruction. |
| 6 | **Test too hard** (floor effect): most students score near 25% even with correct data | Medium | Everyone is "Beginning", so the test cannot show differences or growth | Average near 25% plus few questions clearly above guessing. Across schools: the same questions near 25% everywhere. | Add easier questions for the next round, so the baseline can measure growth. |
| 7 | **Reading too much into small differences** (one subject or section a few points ahead) | High at low scores | Wrong conclusions and unfair comparisons between teachers | Subjects and sections are only called "strongest" or "highest" when 5 or more points ahead | Nothing extra to do. |
| 8 | **Small classes** | High for single sections | Percentages swing by 10 points or more for one student | The strength and misunderstanding thresholds rise for small groups (see the table above) | Treat section results under about 15 students with care. |
| 9 | **Morale**: a principal receives a report full of low numbers | High at this level | The school disengages | The report says "baseline", leads with what students can do, and gives concrete next steps | For schools averaging below 25%, NSF should call or visit before or with the report. Don't let the email arrive alone. |
| 10 | **A low NSF average makes low results look normal** | Medium if many schools are low | "In line with the NSF average" can sound like "fine" | The guessing-level sentence appears whatever the NSF average is | Read the comparison together with the guessing-level line. |
| 11 | **Blank sheet counted as absent**: a student who was present left everything blank | Low | The school average is slightly too high | Blank sheets are counted and shown as absent | If the school says the student was present, enter one answer as wrong so the student counts as 0. |

## What the report will never do

- Show a different number from the real average.
- Rescale or "curve" the scores, or subtract a guessing penalty. A guessing-corrected score is a valid statistic, but a principal cannot check it against the papers.
- Hide subjects or students because their scores are low.
- Rank schools against each other.

## Before approving a school that averages below 30%

1. Open the upload on **Review uploads** and read every data check.
2. If there is a **key** or **column** warning: compare 2–3 rows and the listed questions with the papers. Reject the upload if the data is wrong.
3. If there is a **blank** warning: ask the school about time and missing pages.
4. Click **Preview report card** and read the first page as the principal would.
5. Approve only when the data is right. The app asks you to confirm any warnings and records that you did.
6. For averages below 25%: plan a call or visit to the school to go through the report with the principal.

## How to try it with the sample files

1. On **Schools**, add 7 test schools, or reuse existing ones.
2. On **Answer keys**, upload `0 - Answer key (60 questions).xlsx` with a test name.
3. On **Upload answers**, upload each sample sheet for a different school and this test.
4. On **Review uploads**, open each one to see its data checks, and use **Preview report card** to see the PDF.
5. Delete the sample uploads afterwards, so they don't count in the NSF average or the delivery status.

## Not covered yet

- **Cross-school key check.** When the same question is flagged in most schools on a test, the key is almost certainly wrong for that question. Once several schools are approved, this would be the strongest single check.
- **Growth from baseline to endline.** The baseline wording promises that the next test will show growth. A later version should show each school's change between the two tests.
- **Test difficulty across schools.** Questions that are near 25% in every school are likely too hard or badly worded. Reviewing them improves the next test.
