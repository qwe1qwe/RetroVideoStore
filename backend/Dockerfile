FROM node:20-alpine

WORKDIR /app

COPY backend/package.json ./backend/package.json
RUN cd backend && npm install --omit=dev

COPY backend ./backend
COPY frontend ./frontend

ENV DATA_DIR=/data
ENV FRONTEND_DIR=/app/frontend
ENV PORT=8080

EXPOSE 8080

CMD ["node", "backend/server.js"]
