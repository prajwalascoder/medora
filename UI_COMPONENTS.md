# Medora UI components

| Component | Responsibility |
| --- | --- |
| Shell, Theme, Logo | Role-aware navigation, mobile destinations, persistent theme and identity. |
| Heading, Field, Select, Load, Empty, Notice | Heading hierarchy, labelled controls, loading, empty and error states. |
| FilterPanel, FilterFields | Shared scientific taxonomy, query criteria and mobile filtering. |
| Prompt, MathText, Picture | Text and KaTeX, ordered page segments, option figures, safe crop zoom and missing-image feedback. |
| StudyPlayer, Explanation | Owned session, answer controls, practice feedback, exam palette, deadlines and submission. |
| QuestionTools | Bookmarks, private notes, issue reporting and contextual tutor availability. |
| Metrics, Performance, Insights | Student aggregates with labelled numeric values and accessible progress bars. |
| ReviewQuestion | Side-by-side sources and structured metadata, evidence input and optimistic revision checking. |
| Runtime and offline helpers | Network state, update notification, explicitly stored practice and response replay. |

Use the API projection for the current context. Pass the question object through to the shared renderer. Keep historical segments in source order and preserve the A–D labels. Add tests using real source records when changing render behaviour.
