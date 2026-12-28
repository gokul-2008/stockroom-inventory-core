import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { useQueryClient } from '@tanstack/react-query';
import { Download, FileSpreadsheet, Play, Upload } from 'lucide-react';
import { useImportJobs } from '../../hooks/useInventoryData';
import { useAppContext } from '../../context/AppContext';
import { inventoryService } from '../../services/inventoryService';
import type { ImportJob } from '../../types/inventory';
import { DataTable, ColumnDef } from '../../components/common/DataTable';
import { StatusTag } from '../../components/common/StatusTag';
import { Modal } from '../../components/common/Modal';
import { PageHeader } from '../../components/common/StateViews';
import {
  exportRowsToCsv,
  formatDateTime,
  generateSimpleHash,
} from '../../utils/formatters';

type WorkflowStep = 'UPLOAD' | 'PREVIEW' | 'MAP' | 'VALIDATE' | 'REPORT';

export const ImportsPage: React.FC = () => {
  const { activeCompanyId, session, pushToast } = useAppContext();
  const queryClient = useQueryClient();
  const { data: importJobs = [], isLoading } = useImportJobs();

  const [step, setStep] = useState<WorkflowStep>('UPLOAD');
  const [targetEntity, setTargetEntity] = useState<ImportJob['targetEntity']>('OPENING_BALANCES');
  const [fileName, setFileName] = useState('');
  const [fileFormat, setFileFormat] = useState<'CSV' | 'XLSX'>('CSV');
  const [fileHash, setFileHash] = useState('');
  const [rawHeaders, setRawHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Array<Record<string, string>>>([]);
  const [columnMap, setColumnMap] = useState<{ sku: string; location: string; qty: string }>({
    sku: '',
    location: '',
    qty: '',
  });
  const [validationSummary, setValidationSummary] = useState<{
    total: number;
    valid: number;
    invalid: number;
    duplicates: number;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedJob, setSelectedJob] = useState<ImportJob | null>(null);

  const handleFileUpload = async (file: File) => {
    setErrorMsg(null);

    const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB
    if (file.size > MAX_FILE_SIZE) {
      setErrorMsg('File size exceeds the 5 MB maximum upload limit.');
      return;
    }

    const validExtensions = ['.csv', '.xlsx', '.xls'];
    const fileNameLower = file.name.toLowerCase();
    const isValidExt = validExtensions.some((ext) => fileNameLower.endsWith(ext));
    if (!isValidExt) {
      setErrorMsg('Unsupported file format. Please upload a valid CSV or XLSX spreadsheet.');
      return;
    }

    const ext = fileNameLower.endsWith('.xlsx') || fileNameLower.endsWith('.xls') ? 'XLSX' : 'CSV';
    setFileName(file.name);
    setFileFormat(ext);

    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
        setErrorMsg('The uploaded spreadsheet contains no worksheets.');
        return;
      }
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, {
        defval: '',
      });

      if (jsonRows.length === 0) {
        setErrorMsg('The uploaded file contains zero data rows.');
        return;
      }

      const MAX_ROWS = 5000;
      const MAX_COLUMNS = 50;
      if (jsonRows.length > MAX_ROWS) {
        setErrorMsg(`File contains too many rows (${jsonRows.length}). Maximum allowed is ${MAX_ROWS}.`);
        return;
      }

      const headers = Object.keys(jsonRows[0] || {});
      if (headers.length > MAX_COLUMNS) {
        setErrorMsg(`File contains too many columns (${headers.length}). Maximum allowed is ${MAX_COLUMNS}.`);
        return;
      }

      const sanitizeCell = (val: unknown): string => {
        let str = String(val ?? '').trim();
        if (/^[=+\-@]/.test(str)) {
          str = `'${str}`;
        }
        return str;
      };

      const normalizedRows = jsonRows.map((row) => {
        const out: Record<string, string> = {};
        Object.entries(row).forEach(([k, v]) => {
          out[sanitizeCell(k)] = sanitizeCell(v);
        });
        return out;
      });

      const normalizedHeaders = Object.keys(normalizedRows[0]);
      setRawHeaders(normalizedHeaders);
      setRawRows(normalizedRows);
      setFileHash(generateSimpleHash(`${file.name}:${JSON.stringify(normalizedRows)}`));

      setColumnMap({
        sku: normalizedHeaders.find((h) => h.toLowerCase().includes('sku')) || normalizedHeaders[0] || '',
        location:
          normalizedHeaders.find((h) => h.toLowerCase().includes('loc')) || normalizedHeaders[1] || normalizedHeaders[0] || '',
        qty:
          normalizedHeaders.find((h) => h.toLowerCase().includes('qty') || h.toLowerCase().includes('quant')) ||
          normalizedHeaders[2] ||
          normalizedHeaders[0] ||
          '',
      });
      setStep('PREVIEW');
    } catch {
      setErrorMsg('Unable to parse CSV or XLSX file. Ensure the file is unencrypted and valid.');
    }
  };

  const loadSampleTemplate = () => {
    const sampleRows = [
      { sku: 'ZMD-PHN-A16P-256-OBS', location_code: 'WH-LKO-00', quantity: '25' },
      { sku: 'ZMD-ACC-FLXHUB-9P', location_code: 'STR-LKO-01', quantity: '14' },
      { sku: 'ZMD-PHN-A16P-256-OBS', location_code: 'WH-LKO-00', quantity: '25' },
      { sku: 'ZMD-UNREGISTERED-99', location_code: 'STR-KNP-01', quantity: '4' },
    ];
    setFileName('sample_opening_stock_batch.csv');
    setFileFormat('CSV');
    setRawHeaders(['sku', 'location_code', 'quantity']);
    setRawRows(sampleRows);
    setFileHash(generateSimpleHash(`sample:${Date.now()}`));
    setColumnMap({ sku: 'sku', location: 'location_code', qty: 'quantity' });
    setErrorMsg(null);
    setStep('PREVIEW');
  };

  const handleRunValidation = () => {
    const seen = new Set<string>();
    let valid = 0;
    let invalid = 0;
    let duplicates = 0;

    rawRows.forEach((r) => {
      const skuVal = (r[columnMap.sku] || '').trim().toUpperCase();
      if (!skuVal) {
        invalid += 1;
        return;
      }
      if (seen.has(skuVal)) {
        duplicates += 1;
        return;
      }
      seen.add(skuVal);
      valid += 1;
    });

    setValidationSummary({
      total: rawRows.length,
      valid,
      invalid,
      duplicates,
    });
    setStep('VALIDATE');
  };

  const handleSubmitJob = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const mappedRows = rawRows.map((r) => ({
        sku: r[columnMap.sku] || '',
        location: r[columnMap.location] || '',
        qty: r[columnMap.qty] || '',
      }));
      const job = await inventoryService.submitImportJob({
        companyId: activeCompanyId,
        fileName,
        fileFormat,
        idempotencyHash: fileHash,
        targetEntity,
        uploadedByName: session?.user.fullName || 'Operations Admin',
        rows: mappedRows,
      });
      await queryClient.invalidateQueries({ queryKey: ['importJobs'] });
      await queryClient.invalidateQueries({ queryKey: ['activities'] });
      setSelectedJob(job);
      setStep('REPORT');
      pushToast({
        tone: job.status === 'COMPLETED' ? 'success' : 'warning',
        title: `Import job ${job.jobRef} finished`,
        description: `${job.processedRecords} processed, ${job.failedRecords} errors, ${job.skippedRecords} duplicates skipped.`,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Import submission rejected.');
    } finally {
      setSubmitting(false);
    }
  };

  const jobColumns: ColumnDef<ImportJob>[] = [
    {
      key: 'ref',
      header: 'Job Reference',
      sortValue: (j) => j.jobRef,
      render: (j) => <span className="font-mono text-xs font-semibold text-[#3457D5]">{j.jobRef}</span>,
    },
    {
      key: 'file',
      header: 'File & Format',
      render: (j) => (
        <div>
          <p className="font-medium text-[#20232C]">{j.fileName}</p>
          <p className="mt-0.5 font-mono text-xs text-[#5B635E]">
            {j.fileFormat} · {j.idempotencyHash}
          </p>
        </div>
      ),
    },
    {
      key: 'counts',
      header: 'Record Summary',
      render: (j) => (
        <span className="font-mono text-xs tabular-nums text-[#20232C]">
          Total {j.totalRecords} · Valid {j.validRecords} · Err {j.invalidRecords} · Skip {j.skippedRecords}
        </span>
      ),
    },
    {
      key: 'progress',
      header: 'Progress',
      align: 'right',
      render: (j) => (
        <div className="inline-flex items-center justify-end gap-2">
          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-[#DDDCD2]">
            <div
              className={`h-full rounded-full ${
                j.failedRecords > 0 ? 'bg-[#D5A52E]' : 'bg-[#36A6A0]'
              }`}
              style={{ width: `${j.progressPercent}%` }}
            />
          </div>
          <span className="font-mono text-xs font-semibold tabular-nums text-[#20232C]">
            {j.progressPercent}%
          </span>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortValue: (j) => j.status,
      render: (j) => <StatusTag label={j.status} />,
    },
    {
      key: 'created',
      header: 'Created',
      sortValue: (j) => j.createdAt,
      render: (j) => (
        <span className="font-mono text-xs text-[#5B635E]">{formatDateTime(j.createdAt)}</span>
      ),
    },
  ];

  const stageOrder: WorkflowStep[] = ['UPLOAD', 'PREVIEW', 'MAP', 'VALIDATE', 'REPORT'];
  const currentStepIdx = stageOrder.indexOf(step);

  const stepperStages = [
    { id: 'UPLOAD', label: '1. UPLOAD', active: step === 'UPLOAD', done: currentStepIdx > 0 },
    { id: 'PREVIEW', label: '2. PREVIEW', active: step === 'PREVIEW', done: currentStepIdx > 1 },
    { id: 'MAP', label: '3. MAP', active: step === 'MAP', done: currentStepIdx > 2 },
    {
      id: 'VALIDATE',
      label: '4. VALIDATE',
      active: step === 'VALIDATE' && !submitting,
      done: currentStepIdx > 3 || submitting,
    },
    { id: 'PROCESSING', label: '5. PROCESSING', active: submitting, done: step === 'REPORT' },
    { id: 'REPORT', label: '6. REPORT', active: step === 'REPORT', done: false },
  ];

  const totalProcessedRecords = importJobs.reduce((s, j) => s + j.processedRecords, 0);
  const totalFlaggedRecords = importJobs.reduce(
    (s, j) => s + j.failedRecords + j.skippedRecords,
    0,
  );

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Batch Ingestion Pipeline"
        icon={<FileSpreadsheet className="h-5 w-5" />}
        accentHex="#3457D5"
        title="Data Migration & Import Centre"
        subtitle="Idempotent CSV and XLSX batch ingestion: Upload → Preview → Map Columns → Validate → Process → Row-Level Report."
      />

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        <div className="sr-card-interactive rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-4">
          <p className="text-xs font-medium text-[#5B635E]">Recorded Import Jobs</p>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#3457D5]">
            {importJobs.length}
          </p>
        </div>
        <div className="sr-card-interactive rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-4">
          <p className="text-xs font-medium text-[#5B635E]">Records Validated &amp; Applied</p>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#166661]">
            {totalProcessedRecords}
          </p>
        </div>
        <div className="sr-card-interactive rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-4">
          <p className="text-xs font-medium text-[#5B635E]">Duplicates Skipped / Failed</p>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#7A590D]">
            {totalFlaggedRecords}
          </p>
        </div>
      </div>

      {/* Stepper Header */}
      <section className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-[#DDDCD2] pb-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {stepperStages.map((s) => (
              <span
                key={s.id}
                className={`rounded-sm border px-2.5 py-1 font-mono text-xs transition-colors ${
                  s.active
                    ? 'border-[#3457D5] bg-[#3457D5] font-semibold text-[#FCFBF8]'
                    : s.done
                      ? 'border-[#36A6A0]/45 bg-[#36A6A0]/12 font-medium text-[#166661]'
                      : 'border-[#DDDCD2] bg-[#F5F2EA] text-[#5B635E]'
                }`}
              >
                {s.label}
              </span>
            ))}
          </div>

          <select
            aria-label="Import target entity"
            value={targetEntity}
            onChange={(e) => setTargetEntity(e.target.value as ImportJob['targetEntity'])}
            className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs font-medium text-[#20232C] focus:border-[#3457D5] focus:outline-none sm:w-auto"
          >
            <option value="OPENING_BALANCES">Opening Stock Balances</option>
            <option value="PRODUCTS">Product Catalog &amp; SKUs</option>
            <option value="SERIALIZED_DEVICES">Serialized Devices (IMEI / SN)</option>
          </select>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="mb-4 rounded-md border border-[#D95355]/50 bg-[#D95355]/10 px-3.5 py-2.5 text-xs text-[#AD2F31]"
          >
            {errorMsg}
          </div>
        )}

        {step === 'UPLOAD' && (
          <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-[#3457D5]/45 bg-[#F5F2EA]/70 px-6 py-10 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-md border border-[#3457D5]/25 bg-[#3457D5]/10 text-[#3457D5]">
              <FileSpreadsheet className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="mt-3 font-display text-base font-semibold text-[#20232C]">
              Upload CSV or XLSX Migration Sheet
            </h2>
            <p className="mt-1 max-w-md text-xs leading-relaxed text-[#5B635E]">
              Files are fingerprinted with an idempotency hash so duplicate submissions cannot double-post inventory balances.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md bg-[#3457D5] px-4 text-xs font-semibold text-[#FCFBF8] transition-colors hover:bg-[#2442B0]">
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Select .CSV or .XLSX File</span>
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFileUpload(f);
                  }}
                />
              </label>
              <button
                type="button"
                onClick={loadSampleTemplate}
                className="h-9 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-4 text-xs font-medium text-[#20232C] hover:bg-[#F5F2EA]"
              >
                Load Sample Validation Batch
              </button>
            </div>
          </div>
        )}

        {step === 'PREVIEW' && (
          <div className="space-y-4 text-xs text-[#20232C]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium text-[#20232C]">
                File: <span className="font-mono text-[#3457D5]">{fileName}</span> ({rawRows.length} rows · Idempotency{' '}
                <span className="font-mono">{fileHash}</span>)
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setStep('UPLOAD')}
                  className="rounded-md border border-[#DDDCD2] px-3 py-1.5 font-medium text-[#20232C] hover:bg-[#F5F2EA]"
                >
                  Change File
                </button>
                <button
                  type="button"
                  onClick={() => setStep('MAP')}
                  className="rounded-md bg-[#3457D5] px-4 py-1.5 font-semibold text-[#FCFBF8] hover:bg-[#2442B0]"
                >
                  Continue to Map Columns
                </button>
              </div>
            </div>
            <div className="overflow-x-auto rounded-md border border-[#DDDCD2]">
              <table className="w-full text-left text-[13px] text-[#20232C]">
                <thead className="border-b border-[#DDDCD2] bg-[#F5F2EA] text-xs font-semibold tracking-wide text-[#5B635E]">
                  <tr>
                    {rawHeaders.map((h) => (
                      <th key={h} className="px-3.5 py-2.5 font-mono whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DDDCD2]">
                  {rawRows.slice(0, 5).map((r, i) => (
                    <tr key={i} className="hover:bg-[#F5F2EA]/50">
                      {rawHeaders.map((h) => (
                        <td key={h} className="px-3.5 py-2.5 font-mono text-xs whitespace-nowrap">
                          {r[h]}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {step === 'MAP' && (
          <div className="space-y-4 text-xs text-[#20232C]">
            <h3 className="font-semibold text-[#20232C]">Map Source Columns to StockRoom Fields</h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block font-medium text-[#20232C]">SKU / Identifier Column</label>
                <select
                  value={columnMap.sku}
                  onChange={(e) => setColumnMap({ ...columnMap, sku: e.target.value })}
                  className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 font-mono focus:border-[#3457D5] focus:outline-none"
                >
                  {rawHeaders.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#20232C]">Location Code Column</label>
                <select
                  value={columnMap.location}
                  onChange={(e) => setColumnMap({ ...columnMap, location: e.target.value })}
                  className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 font-mono focus:border-[#3457D5] focus:outline-none"
                >
                  {rawHeaders.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#20232C]">Quantity Column</label>
                <select
                  value={columnMap.qty}
                  onChange={(e) => setColumnMap({ ...columnMap, qty: e.target.value })}
                  className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 font-mono focus:border-[#3457D5] focus:outline-none"
                >
                  {rawHeaders.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setStep('PREVIEW')}
                className="rounded-md border border-[#DDDCD2] px-4 py-2 font-medium text-[#20232C] hover:bg-[#F5F2EA]"
              >
                Back
              </button>
              <button
                type="button"
                onClick={handleRunValidation}
                className="rounded-md bg-[#3457D5] px-4 py-2 font-semibold text-[#FCFBF8] hover:bg-[#2442B0]"
              >
                Run Pre-Import Validation
              </button>
            </div>
          </div>
        )}

        {step === 'VALIDATE' && validationSummary && (
          <div className="space-y-4 text-xs text-[#20232C]">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/70 p-3">
                <p className="text-[#5B635E]">Total Rows</p>
                <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[#20232C]">
                  {validationSummary.total}
                </p>
              </div>
              <div className="rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/70 p-3">
                <p className="text-[#5B635E]">Valid Rows</p>
                <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[#135944]">
                  {validationSummary.valid}
                </p>
              </div>
              <div className="rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/70 p-3">
                <p className="text-[#5B635E]">Skipped Duplicates</p>
                <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[#7A590D]">
                  {validationSummary.duplicates}
                </p>
              </div>
              <div className="rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/70 p-3">
                <p className="text-[#5B635E]">Invalid Rows</p>
                <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[#AD2F31]">
                  {validationSummary.invalid}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setStep('MAP')}
                className="rounded-md border border-[#DDDCD2] px-4 py-2 font-medium text-[#20232C] hover:bg-[#F5F2EA]"
              >
                Adjust Mapping
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleSubmitJob}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#3457D5] px-4 py-2 font-semibold text-[#FCFBF8] hover:bg-[#2442B0] disabled:opacity-60"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{submitting ? 'Processing Background Job...' : 'Submit Idempotent Import Job'}</span>
              </button>
            </div>
          </div>
        )}

        {step === 'REPORT' && selectedJob && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="font-mono text-sm font-semibold text-[#3457D5]">
                  {selectedJob.jobRef}
                </span>
                <StatusTag label={selectedJob.status} />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToCsv(
                      `${selectedJob.jobRef}_results.csv`,
                      selectedJob.rowResults.map((r) => ({
                        rowNumber: r.rowNumber,
                        sku: r.sku,
                        status: r.status,
                        message: r.message,
                      })),
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-3 py-1.5 font-medium text-[#20232C] hover:bg-[#F5F2EA]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download Row Report (CSV)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStep('UPLOAD')}
                  className="rounded-md bg-[#3457D5] px-3 py-1.5 font-semibold text-[#FCFBF8] hover:bg-[#2442B0]"
                >
                  Start New Import
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Import History */}
      <section className="space-y-3">
        <h2 className="font-display text-sm font-semibold text-[#20232C]">
          Import Job History &amp; Processing Reports
        </h2>
        <DataTable
          data={importJobs}
          columns={jobColumns}
          keyExtractor={(j) => j.id}
          onRowClick={(j) => setSelectedJob(j)}
          isLoading={isLoading}
        />
      </section>

      {/* Job Detail Modal */}
      <Modal
        open={Boolean(selectedJob) && step !== 'REPORT'}
        onClose={() => setSelectedJob(null)}
        title={`Import Report · ${selectedJob?.jobRef || ''}`}
        subtitle={
          selectedJob
            ? `${selectedJob.fileName} · Idempotency ${selectedJob.idempotencyHash}`
            : undefined
        }
        size="lg"
      >
        {selectedJob && (
          <div className="space-y-4 text-xs text-[#20232C]">
            <div className="grid grid-cols-3 gap-3 rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/70 p-3.5 sm:grid-cols-6">
              <div>
                <p className="text-[#5B635E]">Total</p>
                <p className="mt-0.5 font-mono font-semibold tabular-nums">{selectedJob.totalRecords}</p>
              </div>
              <div>
                <p className="text-[#5B635E]">Valid</p>
                <p className="mt-0.5 font-mono font-semibold tabular-nums text-[#135944]">{selectedJob.validRecords}</p>
              </div>
              <div>
                <p className="text-[#5B635E]">Processed</p>
                <p className="mt-0.5 font-mono font-semibold tabular-nums text-[#2442B0]">{selectedJob.processedRecords}</p>
              </div>
              <div>
                <p className="text-[#5B635E]">Corrected</p>
                <p className="mt-0.5 font-mono font-semibold tabular-nums">{selectedJob.correctedRecords}</p>
              </div>
              <div>
                <p className="text-[#5B635E]">Skipped</p>
                <p className="mt-0.5 font-mono font-semibold tabular-nums text-[#7A590D]">{selectedJob.skippedRecords}</p>
              </div>
              <div>
                <p className="text-[#5B635E]">Failed</p>
                <p className="mt-0.5 font-mono font-semibold tabular-nums text-[#AD2F31]">{selectedJob.failedRecords}</p>
              </div>
            </div>

            <div className="max-h-64 overflow-y-auto overflow-x-auto rounded-md border border-[#DDDCD2]">
              <table className="w-full text-left text-[13px] text-[#20232C]">
                <thead className="border-b border-[#DDDCD2] bg-[#F5F2EA] text-xs font-semibold tracking-wide text-[#5B635E]">
                  <tr>
                    <th className="px-3.5 py-2.5 whitespace-nowrap">Row</th>
                    <th className="px-3.5 py-2.5 whitespace-nowrap">SKU</th>
                    <th className="px-3.5 py-2.5 whitespace-nowrap">Result</th>
                    <th className="px-3.5 py-2.5">Diagnostic Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DDDCD2]">
                  {selectedJob.rowResults.map((r, i) => (
                    <tr key={i} className="hover:bg-[#F5F2EA]/50">
                      <td className="px-3.5 py-2.5 font-mono text-xs tabular-nums">{r.rowNumber}</td>
                      <td className="px-3.5 py-2.5 font-mono text-xs whitespace-nowrap">{r.sku}</td>
                      <td className="px-3.5 py-2.5 whitespace-nowrap">
                        <StatusTag label={r.status} />
                      </td>
                      <td className="px-3.5 py-2.5 text-xs text-[#5B635E]">{r.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() =>
                  exportRowsToCsv(
                    `${selectedJob.jobRef}_row_results.csv`,
                    selectedJob.rowResults.map((r) => ({
                      rowNumber: r.rowNumber,
                      sku: r.sku,
                      status: r.status,
                      message: r.message,
                    })),
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-md bg-[#3457D5] px-4 py-2 font-semibold text-[#FCFBF8] hover:bg-[#2442B0]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download Row Results CSV</span>
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
