# Training AI Coach

Plan your training week, log the weight and reps you actually lift, and see how your workouts and body measurements change over time. An optional AI coach uses your training history and goals to help you plan your next session.

[Try the browser demo](https://ai-training-coach-6880b.web.app/) · [Run locally](#run-locally) · [Developer guides](#developer-guides)

![Mobile demo showing Today, two sets being logged, and the saved workout in history](docs/demo/workout-overview.gif)

On the landing page, select **Try the demo**. It runs with sample data and simulated AI replies in your browser, with no account required. Personal accounts require approval. The app is available in English and Spanish.

## What you can do

| Area | Features |
| --- | --- |
| **Today** | Start or resume a scheduled workout, review your week, and log meals and daily check-ins. |
| **Train** | Build or generate routines, schedule training days, and log sets with weights, reps and an optional rest timer. |
| **Progress** | Review completed workouts and exercise progress, chart body measurements, and import PDF or image reports. |
| **Coach** | Ask about training, nutrition and progress. Review and remove goals or preferences saved in coach memory. |

Routine edits preserve completed workouts and exercise history. Active workouts can be resumed with their recorded sets after you edit the routine.

## Run locally

Use Node.js **22.12 or later in the 22.x series**. Run these commands from the repository root.

```sh
npm ci --prefix web
npm run dev --prefix web -- --host 127.0.0.1
```

Open the URL printed by Vite and select **Try the demo**. The browser demo runs without Firebase emulators or OpenAI credentials.

## How it works

The mobile-first client uses **React, TypeScript and Material UI**. **Firebase Auth, Firestore and Storage** handle sign-in and account-scoped data, with access enforced by security rules and server-side checks. **Python Cloud Functions** handle access approvals, measurement imports and coaching. **LangGraph** routes coaching requests through the **OpenAI Responses API** using workload identity.

## Developer guides

| Guide | Covers |
| --- | --- |
| [Local development](docs/LOCAL_DEVELOPMENT.md) | Firebase emulators and local test accounts |
| [Validation](docs/VALIDATION.md) | `npm run check`, including the full local Playwright suite |
| [QA and release setup](docs/QA.md) | Isolated QA, synthetic accounts and deployment |
| [OpenAI setup](docs/OPENAI_SETUP.md) | Workload identity and model configuration |
| Release status | [Production](docs/PRODUCTION_SETUP_STATUS.md) · [QA](docs/QA_SETUP_STATUS.md) |

## License and credits

The source requires written permission to reuse. [Project license](LICENSE.md)

Exercise data and demonstrations come from [free-exercise-db](https://github.com/yuhonas/free-exercise-db).
