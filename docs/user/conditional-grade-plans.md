# Conditional grading in a syllabus plan

Ask the grade simulator to use the rules from your course outline. It can compare a base weighting with alternative weightings. For example, if a midterm is worth 40% and a final is worth 60%, but the final replaces the midterm when it helps, use a second weighting of 0% and 100%. With a 90% midterm, an 85% target requires **81.67%** on the final. With the midterm unknown, the final needed is between **75% and 85%**. These are bounds, not an assumption that missing work got zero.

- Every alternative names the same components and allocates exactly 100%. The simulator chooses the highest **whole** course total. It never cherry-picks weights from different schemes.
- A component can cap its base course points (including bonus points), and require passing at least N items at a stated percentage. Count hurdles use non-excused items before applying best-of rules. Excusing an item does not silently lower an explicit N. Existing weighted-point hurdles still use the **base** component points. A numerical total alone does not guarantee a pass.
- A plan can define a shared budget of grace days and an additive deduction in **percentage points per uncovered day** for eligible components. In a what-if, supply the days late and the grace days to spend on each affected item. Hayzen does not infer lateness, allocate days automatically, or deduct from an already posted grade. It rejects requests exceeding the budget.
- Study priorities can use the course-point swing of one open item from 0 to 100 with other open scores held at zero. This is not a forecast of your score or the value of a study hour. Check pass hurdles even for items with no numerical point gain.
- Required scores use the lowest passing hundredth of a percentage point. Only nonnegative weights, best-of, caps, rising pass thresholds, and explicit late deductions are supported. An arbitrary conditional formula (such as one that **penalizes** a higher grade) is not modeled. Do not substitute a different rule; ask the instructor when the outline is unclear.

A temporary plan or late scenario is an estimate. It does not edit grades or automatically change an approved outline.
