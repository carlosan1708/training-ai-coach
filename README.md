<h1 align="center">Training AI Coach</h1>

<p align="center">
  A workout log, routine planner, and AI coach that share the same training history.
</p>

<p align="center">
  <a href="https://ai-training-coach-6880b.web.app/"><strong>Try the interactive demo →</strong></a>
  · <a href="#run-locally">Run locally</a>
  · <a href="#developer-guides">Developer guides</a>
</p>

<p align="center">
  <a href="https://ai-training-coach-6880b.web.app/">
    <img src="docs/demo/workout-overview.gif" width="1080" alt="Training AI Coach demo. Open a planned workout, save two sets of bench press, and review workout history and measurement trends.">
  </a>
</p>

<p align="center">
  <sub>Try the demo without an account. It uses sample workouts and simulated AI replies. Available in English and Spanish.</sub>
</p>

## Plan, train, and review

- **Plan a training week.** Build a routine or generate one with AI, then assign its days to your weekly schedule.
- **Log what you lift.** Record weights and reps as you go, use the rest timer, and resume a workout with its completed sets intact.
- **See your progress.** Compare reps by set, revisit past sessions after changing a routine, and chart measurements you enter or import from reports.
- **Ask the coach.** Get help adjusting your next session or reviewing nutrition and progress. You can review and remove what the coach remembers.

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

The local exercise catalog extends [free-exercise-db](https://github.com/yuhonas/free-exercise-db). Its original photo pairs are served by that project. The bundled GIF excerpts and thumbnails are adapted from videos by Goulart via [wger](https://wger.de/), licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). [Individual sources and changes](web/public/demos/credits.txt).
