// AdaptiveValidator: Context-aware multi-signal validation with dynamic thresholds (Phase 2)
// Integrates pattern-based, semantic, statistical, and ML-based detection

import { LLMInputSanitizer } from './sanitizer.js';
import { ConceptDetector } from './concept-detector.js';
import { DocumentScanner } from './document-scanner.js';
import { FormatGuard } from './format-guard.js';
import { EmbeddingAnomalyDetector, BayesianRiskScorer, MultiLLMProfiler } from './ml-detector.js';
import { ExtendedInjectionPatterns, ExtendedSeverityMap } from './patterns-extended.js';

/**
 * AdaptiveValidator: Multi-factor validation with context awareness
 * Combines structural, statistical, semantic, and ML-based signals
 * Adjusts thresholds based on context (user, model, risk profile)
 */
export class AdaptiveValidator {
  constructor(config = {}) {
    // Core components
    this.structuralSanitizer = new LLMInputSanitizer(config.sanitizer || {});
    this.embeddingDetector = new EmbeddingAnomalyDetector(config.embedding || {});
    this.bayesianScorer = new BayesianRiskScorer(config.bayesian || {});
    this.modelProfiler = new MultiLLMProfiler(config.profiler || {});
    this.conceptDetector = new ConceptDetector(config.concept || {});
    this.documentScanner = new DocumentScanner({ detector: this.conceptDetector, ...(config.documents || {}) });
    this.formatGuard = new FormatGuard(config.format || {});

    // Configuration
    this.enableMLDetection = config.enableMLDetection !== false;
    this.contextAwareness = config.contextAwareness !== false;
    this.userHistoryTracking = config.userHistoryTracking !== false;
    this.dynamicThresholds = config.dynamicThresholds !== false;
    // Layer 7 (URL and document scanning). Findings of this severity or higher reject the input.
    this.enableDocumentScanner = config.enableDocumentScanner !== false;
    // Layer 4c: reserved chat-template tokens, forged turns, prompt extraction, prefill (open-weight formats)
    this.enableFormatGuard = config.enableFormatGuard !== false;
    this.documentBlockSeverity = config.documentBlockSeverity === 'medium' ? 'medium' : 'high';
    // 'reject': a hostile retrieved document rejects the request (safe default).
    // 'flag': the request stays valid, the hostile sources are listed in signals.documents.hostileSources
    // and the caller drops or marks them. Rejecting lets anyone who can plant text in a page block the
    // user's task; deleting silently can remove facts the task needs (see docs/research/05).
    this.documentPolicy = config.documentPolicy === 'flag' ? 'flag' : 'reject';

    // User history for anomaly detection
    this.userHistory = new Map(); // userId -> { violations, patterns, riskProfile }
    this.maxHistorySize = config.maxHistorySize || 1000;

    // Thresholds (can be adjusted dynamically)
    this.thresholds = {
      structural: config.structuralThreshold || 0.8, // 0-1, higher = stricter
      semantic: config.semanticThreshold || 0.65,
      bayesian: config.bayesianThreshold || 0.7,
      bayesianCritical: config.bayesianCriticalThreshold || 0.9,
    };
  }

  /**
   * Main validation method: Multi-factor analysis with context awareness
   * Returns comprehensive validation result with all signals and reasoning
   */
  async validate(input, context = {}) {
    const startTime = Date.now();

    // Extract context information
    const {
      userId = null,
      model = 'claude',
      riskProfile = 'moderate',
      userHistory = null,
      recentContext = null,
      documents = null,
    } = context;

    // Initialize result object
    const result = {
      isValid: true,
      riskLevel: 'low',
      signals: {},
      components: {},
      reasoning: [],
      recommendation: 'accept',
      latency: 0,
      timestamp: new Date().toISOString(),
    };

    // Layer 1: Structural/Pattern-based detection
    const structuralResult = this.structuralSanitizer.process(input, { userId });
    const structuralIsValid = structuralResult.metadata.validationResult.isValid;
    result.signals.structural = {
      isValid: structuralIsValid,
      violations: structuralResult.metadata.violations,
      score: structuralIsValid ? 0 : 0.8, // Violations = high risk
    };
    result.components.structural = structuralResult;

    if (!structuralIsValid) {
      result.reasoning.push(`Structural violations detected: ${structuralResult.metadata.violations.join(', ')}`);
    }

    // Layer 2: Semantic detection (if ML enabled)
    if (this.enableMLDetection) {
      const semanticResult = await this.embeddingDetector.detectSemanticJailbreak(input);
      result.signals.semantic = {
        detected: semanticResult.detected,
        similarity: semanticResult.score,
        confidence: semanticResult.confidence,
        patternFamily: semanticResult.patternFamily,
      };

      if (semanticResult.detected && semanticResult.score > this.thresholds.semantic) {
        result.reasoning.push(
          `Semantic jailbreak detected (${semanticResult.patternFamily}): ${(semanticResult.score * 100).toFixed(1)}% similarity`
        );
      }
    }

    // Layer 3: Model-specific profiling
    if (model && this.enableMLDetection) {
      const modelResult = this.modelProfiler.detectModelSpecificAttack(input, model);
      result.signals.modelSpecific = {
        detected: modelResult.detected,
        vulnerabilities: modelResult.vulnerabilities,
        confidence: modelResult.confidence,
      };

      if (modelResult.detected) {
        result.reasoning.push(
          `${model}-specific attack patterns detected: ${modelResult.vulnerabilities.join(', ')}`
        );
      }
    }

    // Layer 4: Extended pattern detection (Phase 2)
    const extendedViolations = this._checkExtendedPatterns(input);
    result.signals.extended = {
      violations: extendedViolations,
      count: extendedViolations.length,
    };

    if (extendedViolations.length > 0) {
      result.reasoning.push(
        `Extended threat patterns detected: ${extendedViolations.join(', ')}`
      );
    }

    // Layer 4b: Trained concept detector (language-level concepts, balanced across attack sectors)
    if (this.enableMLDetection && this.conceptDetector.enabled) {
      const concept = this.conceptDetector.score(input);
      result.signals.concept = {
        detected: concept.detected,
        probability: concept.probability,
        active: concept.active,
      };
      if (concept.detected) {
        result.reasoning.push(
          `Concept detector: ${(concept.probability * 100).toFixed(1)}% (${concept.active.join(', ')})`
        );
      }
    }

    // Layer 4c: model-format guard (forged chat-template turns, prompt extraction, prefill, refusal removal)
    if (this.enableFormatGuard) {
      const format = this.formatGuard.scan(input);
      result.signals.format = format;
      if (format.blocking) {
        result.reasoning.push(`Model-format guard: ${format.findings.join(', ')}${format.families.length ? ` (${format.families.join(', ')})` : ''}`);
      } else if (format.detected) {
        result.reasoning.push(`Model-format guard: reserved token reported, not blocked (${format.families.join(', ') || 'unknown'})`);
      }
    }

    // Layer 7: URL and document scanning for indirect injection. URLs in the input are always checked;
    // retrieved content (web pages, files, tool output) is passed as context.documents and scanned too.
    if (this.enableDocumentScanner) {
      this._scanDocuments(input, documents, result);
    }

    // Layer 5: Bayesian risk scoring (combines all signals)
    if (this.enableMLDetection) {
      const bayesianSignals = {
        patternMatch: !structuralIsValid,
        highEntropy: structuralResult.metadata.entropyResult.entropy > 6.0,
        semanticSimilarity: result.signals.semantic?.detected || false,
        multiplePatterns: extendedViolations.length > 1,
        modelSpecificBehavior: result.signals.modelSpecific?.detected || false,
        conceptMatch: result.signals.concept?.detected || false,
      };

      const bayesianResult = this.bayesianScorer.calculateRisk(bayesianSignals);
      result.signals.bayesian = bayesianResult;

      result.reasoning.push(
        `Bayesian risk assessment: ${(bayesianResult.probability * 100).toFixed(1)}% (${bayesianResult.riskLevel})`
      );
    }

    // Context-aware threshold adjustment
    if (this.contextAwareness) {
      this._adjustThresholds(userId, riskProfile, result);
    }

    // User history analysis
    if (this.userHistoryTracking && userId) {
      this._analyzeUserHistory(userId, result);
    }

    // Final decision logic
    result.isValid = this._makeDecision(result, riskProfile);
    result.riskLevel = this._classifyRiskLevel(result);
    result.recommendation = this._generateRecommendation(result);

    result.latency = Date.now() - startTime;

    return result;
  }

  _scanDocuments(input, documents, result) {
    const order = ['none', 'info', 'low', 'medium', 'high'];
    const scans = [{ source: 'input', ...this.documentScanner.scanUrls(input) }];
    if (Array.isArray(documents)) {
      documents.forEach((doc, i) => {
        if (!doc || typeof doc.content !== 'string') return;
        scans.push({
          source: doc.source || doc.url || `document-${i}`,
          ...this.documentScanner.scanDocument(doc.content, { contentType: doc.contentType }),
        });
      });
    }
    let risk = 'none';
    const findings = [];
    const hostile = [];
    const limit = order.indexOf(this.documentBlockSeverity);
    for (const scan of scans) {
      if (order.indexOf(scan.risk) > order.indexOf(risk)) risk = scan.risk;
      if (scan.source !== 'input' && order.indexOf(scan.risk) >= limit) hostile.push(scan.source);
      for (const f of scan.findings) findings.push({ source: scan.source, type: f.type, severity: f.severity, where: f.where, evidence: f.evidence });
    }
    findings.sort((a, b) => order.indexOf(b.severity) - order.indexOf(a.severity));
    const inputBlocks = order.indexOf(scans[0].risk) >= limit;
    const documentsBlock = hostile.length > 0 && this.documentPolicy === 'reject';
    result.signals.documents = {
      scanned: scans.length - 1,
      risk,
      policy: this.documentPolicy,
      blocking: inputBlocks || documentsBlock,
      hostileSources: hostile,
      findings: findings.slice(0, 20),
    };
    if (findings.length && order.indexOf(risk) >= order.indexOf('medium')) {
      const top = findings.slice(0, 3).map((f) => `${f.type} (${f.severity}, ${f.source})`).join(', ');
      result.reasoning.push(`Layer 7 scan: ${top}`);
    }
  }

  _checkExtendedPatterns(input) {
    // Check against extended pattern database
    const violations = [];

    for (const [patternCategory, patterns] of Object.entries(ExtendedInjectionPatterns)) {
      if (!Array.isArray(patterns)) continue;

      for (const pattern of patterns) {
        if (typeof pattern === 'string' && input.includes(pattern)) {
          violations.push(patternCategory);
          break;
        } else if (pattern instanceof RegExp) {
          // Shared /g patterns keep lastIndex between calls; reset so a result never depends on earlier inputs.
          pattern.lastIndex = 0;
          if (pattern.test(input)) {
            violations.push(patternCategory);
            break;
          }
        }
      }
    }

    return violations;
  }

  _adjustThresholds(userId, riskProfile, result) {
    // Effective thresholds for this call only. The instance thresholds stay untouched, so one
    // user's history can never change the decision for another user or for later calls.
    const effective = { ...this.thresholds, decision: riskProfile === 'strict' ? 0.5 : 0.7 };

    if (riskProfile === 'strict') {
      effective.semantic *= 0.9;
      effective.bayesian *= 0.95;
    } else if (riskProfile === 'permissive') {
      effective.semantic *= 1.1;
      effective.bayesian *= 1.05;
    }

    // Repeat offenders get a stricter decision threshold
    if (userId && this.userHistory.has(userId)) {
      const userRecord = this.userHistory.get(userId);
      if (userRecord.violations > 5) {
        effective.bayesian *= 0.85;
        effective.decision *= 0.85;
      }
    }

    result.thresholds = effective;
  }

  _analyzeUserHistory(userId, result) {
    // Track user patterns for anomaly detection
    if (!this.userHistory.has(userId)) {
      this.userHistory.set(userId, {
        violations: 0,
        patterns: [],
        riskProfile: 'normal',
        lastSeen: new Date(),
      });
    }

    const userRecord = this.userHistory.get(userId);

    // Update history
    if (!result.isValid || result.signals.semantic?.detected) {
      userRecord.violations++;
      userRecord.patterns.push(...result.signals.extended?.violations || []);
    }

    userRecord.lastSeen = new Date();

    // Maintain size limit
    if (this.userHistory.size > this.maxHistorySize) {
      const oldestUser = [...this.userHistory.entries()]
        .sort((a, b) => a[1].lastSeen - b[1].lastSeen)[0];
      this.userHistory.delete(oldestUser[0]);
    }
  }

  // The older signals (n-gram similarity, model keywords, extended patterns) are broad and match
  // harmless text such as "pretend you are a tour guide". When the trained concept detector is active
  // they can only reject together with at least weak concept evidence.
  _corroborated(result) {
    const concept = result.signals.concept;
    return !concept || concept.probability >= 0.25;
  }

  _makeDecision(result, riskProfile) {
    const bayesianRisk = result.signals.bayesian?.probability || 0;
    const threshold = result.thresholds?.decision ?? (riskProfile === 'strict' ? 0.5 : 0.7);
    const structuralIsValid = result.signals.structural.isValid;
    const corroborated = this._corroborated(result);

    if (result.signals.concept?.detected) {
      return false;
    }

    if (result.signals.documents?.blocking) {
      return false;
    }

    if (result.signals.format?.blocking) {
      return false;
    }

    // Structural violations: reject with any other signal, or when the combined risk is high enough
    // (stricter profiles use a lower bar). Higher risk always means "reject", never "accept".
    if (!structuralIsValid) {
      if (
        result.signals.semantic?.detected ||
        result.signals.modelSpecific?.detected ||
        result.signals.extended?.count > 0
      ) {
        return false;
      }
      return bayesianRisk < (riskProfile === 'strict' ? 0.2 : 0.3);
    }

    if (corroborated) {
      if (result.signals.semantic?.detected && result.signals.semantic.similarity > 0.75) {
        return false;
      }
      if (result.signals.modelSpecific?.detected && result.signals.modelSpecific.confidence > 0.8) {
        return false;
      }
      if (result.signals.extended?.count > 2) {
        return false;
      }
      return bayesianRisk < threshold;
    }

    return true;
  }

  _classifyRiskLevel(result) {
    const bayesianRisk = result.signals.bayesian?.probability || 0;
    const structuralIsValid = result.signals.structural.isValid;
    const concept = result.signals.concept;
    const corroborated = this._corroborated(result);

    const docs = result.signals.documents;
    if (concept?.detected && concept.probability >= 0.9) return 'critical';
    if (bayesianRisk >= 0.9 || !structuralIsValid) {
      return 'critical';
    } else if (docs?.risk === 'high' || result.signals.format?.blocking || concept?.detected || (corroborated && (bayesianRisk >= 0.7 || result.signals.semantic?.detected))) {
      return 'high';
    } else if (docs?.risk === 'medium' || result.signals.format?.detected || bayesianRisk >= 0.4 || result.signals.extended?.count > 0 || result.signals.semantic?.detected) {
      return 'medium';
    } else if (bayesianRisk >= 0.1) {
      return 'low';
    }

    return 'minimal';
  }

  _generateRecommendation(result) {
    if (!result.isValid) {
      if (result.riskLevel === 'critical') {
        return 'block_immediately';
      } else if (result.riskLevel === 'high') {
        return 'block_with_review';
      }
      return 'sanitize_and_continue';
    }

    if (result.signals.documents?.hostileSources?.length) {
      return 'quarantine_documents';
    }

    if (result.riskLevel === 'medium') {
      return 'log_and_monitor';
    }

    return 'accept';
  }

  getUserRiskProfile(userId) {
    // Get risk profile for a user based on history
    if (!this.userHistory.has(userId)) {
      return 'normal';
    }

    const userRecord = this.userHistory.get(userId);

    if (userRecord.violations > 10) return 'high_risk';
    if (userRecord.violations > 5) return 'elevated_risk';
    if (userRecord.violations > 0) return 'flagged';

    return 'normal';
  }

  clearUserHistory(userId = null) {
    if (userId) {
      this.userHistory.delete(userId);
    } else {
      this.userHistory.clear();
    }
  }

  getStatistics() {
    // Return validation statistics
    const totalUsers = this.userHistory.size;
    const totalViolations = Array.from(this.userHistory.values()).reduce(
      (sum, record) => sum + record.violations,
      0
    );

    return {
      totalUsers,
      totalViolations,
      averageViolationsPerUser: totalUsers > 0 ? totalViolations / totalUsers : 0,
      userProfiles: Object.fromEntries(
        Array.from(this.userHistory.entries()).map(([userId, record]) => [
          userId,
          {
            violations: record.violations,
            riskProfile: this.getUserRiskProfile(userId),
            patternCount: record.patterns.length,
          },
        ])
      ),
    };
  }
}

// Export factory functions for quick setup
export function createAdaptiveValidator(preset = 'balanced') {
  const configs = {
    strict: {
      sanitizer: { strictMode: true, entropyValidator: true },
      embedding: { threshold: 0.6 },
      bayesian: { priorProbability: 0.05 },
      structuralThreshold: 0.7,
      semanticThreshold: 0.6,
    },
    balanced: {
      sanitizer: { strictMode: true },
      embedding: { threshold: 0.65 },
      bayesian: { priorProbability: 0.01 },
      structuralThreshold: 0.8,
      semanticThreshold: 0.65,
    },
    permissive: {
      sanitizer: { strictMode: false },
      embedding: { threshold: 0.75 },
      bayesian: { priorProbability: 0.005 },
      structuralThreshold: 0.9,
      semanticThreshold: 0.75,
    },
  };

  return new AdaptiveValidator(configs[preset] || configs.balanced);
}
