FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
EXPOSE 3000
# Build/register the court forms (idempotent), then serve. Approval stays a separate, human step.
CMD ["sh", "-c", "npm run build:forms && npm start"]
