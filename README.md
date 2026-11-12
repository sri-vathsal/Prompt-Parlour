# Prompt Parlour

A small, private-by-default web app for sending one prompt to Google Gemini and NVIDIA NIM in parallel, then comparing their responses side by side. It uses only Node.js built-ins; prompts and responses are held in memory for the request and are not saved by the app.

## Requirements

- Node.js 18 or newer
- API keys for whichever providers you want to use
- A model ID supported by each provider's API

## Setup

1. Copy `.env.example` to `.env`.
2. Add providers one at a time: fill in both variables for the provider you want to enable and leave the other provider blank. Get a Gemini key from [Google AI Studio](https://aistudio.google.com/apikey), and choose a current model ID from the [Gemini model docs](https://ai.google.dev/gemini-api/docs/models). Get an NVIDIA API key and choose a model from [NVIDIA Build](https://build.nvidia.com/explore/discover). NVIDIA uses its OpenAI-compatible chat-completions API; the endpoint is configured by the app and the model ID is configurable in `.env`.
3. Start the server:

   ```sh
   npm start
   ```

4. Open [http://localhost:3000](http://localhost:3000).

The app sends a prompt only to providers that are configured and selected. It displays the selected third-party providers before submission. API keys stay on the server and are never sent to the browser. The app does not save prompts or responses. Your requests are subject to each provider's own privacy and data-retention policies.

For example, to enable Gemini only, fill in `GEMINI_API_KEY` and `GEMINI_MODEL` and leave NVIDIA blank. To enable NVIDIA only, fill in `NVIDIA_API_KEY` and `NVIDIA_MODEL` and leave Gemini blank. To use both, fill in both pairs. Restart the server after changing `.env` so the new values are loaded. Never paste API keys into the browser or commit `.env`; it is gitignored. `.env.example` contains placeholders only.

Set `PORT` to change the local server port.

## Tests

Run the focused server and provider behavior tests with:

```sh
npm test
```
