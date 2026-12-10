FROM node:22-alpine
# Aria's own browser: headless Chromium driven over the DevTools protocol (no npm packages)
RUN apk add --no-cache chromium nss freetype harfbuzz ttf-freefont font-noto font-noto-emoji ca-certificates
ENV CHROME_PATH=/usr/bin/chromium-browser
WORKDIR /app
COPY . .
ENV PORT=3000 DATA_DIR=/data
EXPOSE 3000
CMD ["node", "server.js"]
