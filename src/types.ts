// src/types.ts
// インタビューシミュレーター 型定義（v2 — Supabase対応版）

// =============================================
// ユーザー関連
// =============================================

export interface UserProfile {
  id: string;
  name: string;
  email?: string;
  role?: string;
  organization?: string;
}

// =============================================
// ツール関連
// =============================================

export interface Tool {
  tool_id: string;
  name: string;
  description?: string;
  products: string[];
  tasks: string[];
  status: 'active' | 'development' | 'maintenance';
}

// =============================================
// ペルソナ関連
// =============================================

export type AgeGroup = '10代' | '20代' | '30代' | '40代' | '50代' | '60代' | '70代以上';
export type Gender = '男性' | '女性' | 'その他';

export type OccupationType =
  | '会社員（事務職）'
  | '会社員（技術職）'
  | '会社員（営業職）'
  | '会社員（管理職）'
  | '公務員'
  | '自営業・経営者'
  | 'フリーランス'
  | '専門職（医師・弁護士等）'
  | 'パート・アルバイト'
  | '学生'
  | '主婦・主夫'
  | '無職・退職者';

export type ValueType =
  | 'コスパ重視'
  | '品質重視'
  | 'トレンド重視'
  | '安全・安心重視'
  | 'ブランド重視'
  | '環境・エシカル重視'
  | '時短・効率重視'
  | '体験・感動重視';

export interface Persona {
  id: string;
  ageGroup: AgeGroup;
  gender: Gender;
  occupation: OccupationType;
  valueType: ValueType;
  familyStructure?: string;
  annualIncome?: string;
  hobbies?: string;
  customNote?: string;
}

// =============================================
// インタビューセッション関連
// =============================================

export type QuestionType = 'normal' | 'negative' | 'vague' | 'dont_know' | 'no_opinion' | 'rejection';

export interface InterviewSession {
  id: string;
  user_id: string;
  persona: Persona;
  status: 'active' | 'completed' | 'cancelled';
  round: number;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface InterviewMessage {
  id: string;
  session_id: string;
  round: number;
  role: 'interviewer' | 'persona';
  content: string;
  question_type?: QuestionType;
  created_at: string;
}

// =============================================
// 重複管理
// =============================================

export interface UsedResponseTracker {
  session_id: string;
  round: number;
  used_pattern_ids: string[];
  used_template_ids: string[];
}

// =============================================
// テンプレートデータ関連
// =============================================

export type NegativeCategory = 'negative' | 'vague' | 'dont_know' | 'no_opinion' | 'rejection';

export interface NegativeResponseTemplate {
  response: string;
  ageGroup?: AgeGroup;
  occupation?: OccupationType;
}

export interface NegativeQuestionTemplate {
  id: string;
  category: NegativeCategory;
  trigger_keywords: string[];
  response_templates: NegativeResponseTemplate[];
}

export interface AgeGroupPatternEntry {
  id: string;
  response: string;
  tone: string;
  keywords: string[];
}

export interface AgeGroupPattern {
  ageGroup: AgeGroup;
  topic: string;
  patterns: AgeGroupPatternEntry[];
}

export interface OccupationPatternEntry {
  id: string;
  response: string;
  perspective: string;
  keywords: string[];
}

export interface OccupationPattern {
  occupation: OccupationType;
  topic: string;
  patterns: OccupationPatternEntry[];
}

// =============================================
// 学習データ関連
// =============================================

export interface LearnedPreference {
  key: string;
  value: string;
  confidence: number;
  source_round: number;
}
