# Muse

Muse is a visual discovery and social inspiration app for finding, saving, organizing, and sharing ideas.

## Project Status

The active application uses Node.js 22+, Express, React, Vite, and SQLite. The site supports idea discovery and filters, guest and email/password accounts with immediate sign-in, saved ideas, image/video uploads, editable posts, comments, and personal boards. Boards can contain built-in ideas and uploaded posts.

Account data and content are stored in `muse.db`; uploaded media is stored in `uploads/`. The Node app reuses the existing SQLite schema and supports the legacy Werkzeug PBKDF2 and scrypt password hashes. The Python/Flask files remain as historical prototype files and are not used by the current local, Docker, or Render launch paths.

This is an early-stage app. SQLite plus local media storage are intended for the included single-service deployment setup.

## Requirements

- Node.js 22 or newer and npm
- Docker Desktop and Docker Compose, if using containers

## Local Development

Install dependencies and run the Express server with Vite's React development middleware:

```bash
npm ci
npm run dev
```

Open `http://127.0.0.1:5051`. Account creation signs users in immediately and does not send or require a verification email.

Useful commands:

```bash
npm run build       # create frontend/dist for production
npm start           # serve the production build and API
npm audit --omit=dev
```

`MUSE_PORT` changes the local port. `MUSE_DATABASE` and `MUSE_UPLOAD_DIR` override the default `muse.db` and `uploads/` paths. Set `MUSE_SECRET_KEY` to a persistent random value outside local development.

## Docker Compose

Build and run the production container:

```bash
docker compose build
docker compose up -d
docker compose logs -f muse
```

Open `http://127.0.0.1:5051`. Compose mounts `muse.db` and `uploads/` from the project directory so data persists across container rebuilds. Stop the service with `docker compose down`.

## Features

- Search by title, creator, category, media type, and tags; filter the feed by category and media type.
- Browse as a guest or create an email/password account with immediate sign-in; email verification is not required.
- Save ideas locally as a guest or sync them to an account.
- Create boards with names and descriptions, save posts to multiple boards, view board contents, and rename or delete boards.
- Upload images and videos with editable titles before publishing; edit or delete your own posts.
- Comment on uploaded posts; comments display the author and date, and only the comment author can delete them.
- Open ideas for details and video previews, use the device share sheet, or copy a direct link.

## Configuration

| Variable | Purpose |
| --- | --- |
| `PORT` / `MUSE_PORT` | HTTP port; defaults to `5051` locally. |
| `MUSE_DATABASE` | SQLite database path; defaults to `muse.db`. |
| `MUSE_UPLOAD_DIR` | Uploaded media directory; defaults to `uploads/`. |
| `MUSE_SECRET_KEY` | Session signing secret; set a persistent secret in deployment. |
| `MUSE_COOKIE_SECURE` | Set to `1` when serving over HTTPS. |

Email is not required for account verification. Sign-up uses the provided email as the account identifier and creates an active session immediately.

## Render Deployment

`render.yaml` defines a Node web service, build/start commands, a persistent disk for the database and uploads, and environment settings. To deploy, push the repository to GitHub, create a Render Blueprint from it, and apply the configuration. The Blueprint generates `MUSE_SECRET_KEY`. The configured service and 1 GB disk may incur charges; check current Render pricing before deploying.

## Google Cloud Run

Muse is currently deployed publicly in `us-central1` at [https://muse-944888406466.us-central1.run.app](https://muse-944888406466.us-central1.run.app). Account creation signs users in immediately without email verification. The service uses Cloud Run's ephemeral filesystem for SQLite and uploads, so user data is not durable across instance replacement; configure Cloud SQL and Cloud Storage before production use.

## GitHub Actions

The workflow in `.github/workflows/ci.yml` runs on pushes and pull requests. It installs dependencies from `package-lock.json`, builds the React frontend, runs the API integration tests, audits production dependencies, and builds the Docker image.

`.github/workflows/deploy.yml` deploys to Cloud Run after those checks pass on `main` (and supports manual runs on `main`). It uses GitHub OIDC federation; no service-account key is stored in GitHub. Before it can deploy, configure the following once in project `muse-517800` and GitHub repository `ebyanh/muse.`:

1. Create a deployer service account and a Workload Identity Federation provider restricted to this repository's `main` branch:

	 ```bash
	 gcloud iam service-accounts create muse-deployer --project=muse-517800
	 gcloud iam workload-identity-pools create github-actions --location=global --project=muse-517800
	 gcloud iam workload-identity-pools providers create-oidc github \
		 --location=global \
		 --workload-identity-pool=github-actions \
		 --issuer-uri=https://token.actions.githubusercontent.com \
		 --attribute-mapping='google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref' \
		 --attribute-condition="assertion.repository == 'ebyanh/muse.' && assertion.ref == 'refs/heads/main'" \
		 --project=muse-517800
	 ```

2. Grant the deployer permission to publish images, update Cloud Run, and act as the runtime service account:

	 ```bash
	 gcloud projects add-iam-policy-binding muse-517800 \
		 --member=serviceAccount:muse-deployer@muse-517800.iam.gserviceaccount.com \
		 --role=roles/run.admin
	 gcloud artifacts repositories add-iam-policy-binding cloud-run-source-deploy \
		 --location=us-central1 --project=muse-517800 \
		 --member=serviceAccount:muse-deployer@muse-517800.iam.gserviceaccount.com \
		 --role=roles/artifactregistry.writer
	 gcloud iam service-accounts add-iam-policy-binding muse-runtime@muse-517800.iam.gserviceaccount.com \
		 --project=muse-517800 \
		 --member=serviceAccount:muse-deployer@muse-517800.iam.gserviceaccount.com \
		 --role=roles/iam.serviceAccountUser
	 gcloud iam service-accounts add-iam-policy-binding muse-deployer@muse-517800.iam.gserviceaccount.com \
		 --project=muse-517800 \
		 --member='principalSet://iam.googleapis.com/projects/944888406466/locations/global/workloadIdentityPools/github-actions/attribute.repository/ebyanh/muse.' \
		 --role=roles/iam.workloadIdentityUser
	 ```

3. Add these Actions **repository variables** under **Settings → Secrets and variables → Actions → Variables**:

	 | Variable | Value |
	 | --- | --- |
	 | `GCP_WIF_PROVIDER` | `projects/944888406466/locations/global/workloadIdentityPools/github-actions/providers/github` |
	 | `GCP_DEPLOYER_SERVICE_ACCOUNT` | `muse-deployer@muse-517800.iam.gserviceaccount.com` |

The deploy workflow will not authenticate until its Workload Identity Federation provider, service account, IAM bindings, and GitHub repository variables above are configured. It deploys the current single-container configuration. Cloud Run's writable filesystem is ephemeral, so account and upload data are not yet durable across instance replacement; configure persistent database and object storage before treating this as a production service.

## AI Tool Usage

GitHub Copilot in VS Code was used as an AI coding assistant throughout development, from shaping the initial prototype and breaking feature requests into implementation steps to writing and updating code, debugging local behavior, and maintaining setup and project documentation. During the Node/React migration, Copilot assisted with the Express API, React client, and preserving existing account and SQLite data behavior.

AI assistance was used during development, not as a runtime feature: Muse does not send user content to an AI service. Generated changes were checked with project builds, API/browser workflows, dependency audits, and Docker Compose builds where noted. Product decisions, configuration, and final verification remain the responsibility of the project maintainer.