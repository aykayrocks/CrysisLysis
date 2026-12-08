FROM python:3.12-slim
WORKDIR /app
COPY medsupply.py index.html ./
COPY static ./static
RUN useradd -m app && mkdir /data && chown app /data
USER app
ENV MS_PROD=1 MS_ACCESS=readonly MS_DB=/data/medsupply.db PORT=8000
EXPOSE 8000
CMD ["python", "-c", "import medsupply as m,os; os.path.exists(os.environ['MS_DB']) or print('Demo password:', m.seed()); m.serve(int(os.environ.get('PORT', '8000')),'0.0.0.0').serve_forever()"]