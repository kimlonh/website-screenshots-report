FROM apify/actor-node-playwright-chrome:22-1.66.1-slim
COPY --chown=myuser:myuser package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --chown=myuser:myuser . ./
CMD ["npm", "start", "--silent"]
