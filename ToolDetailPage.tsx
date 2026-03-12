// src/pages/ToolDetailPage.tsx
import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, useOutletContext, Navigate } from 'react-router-dom';
import { ArrowLeft, Loader2, Wrench } from 'lucide-react';
import { supabase } from '../supabaseClient';
import { Tool, UserProfile } from '../types';
import { LlmoToolPage } from '../../components/LlmoToolPage';
import { PageSpeedToolPage } from '../../components/PageSpeedToolPage';
import { SuggestKeywordToolPage } from '../../components/SuggestKeywordToolPage';
import { SiteUrlFetcherToolPage } from '../../components/SiteUrlFetcherToolPage';
import { DomainAggregatorToolPage } from '../../components/DomainAggregatorToolPage';
import { LlmResponseGeneratorToolPage } from '../../components/LlmResponseGeneratorToolPage';
import { KeywordToPromptToolPage } from '../../components/KeywordToPromptToolPage';
import { InterviewSimulatorToolPage } from '../../components/InterviewSimulatorToolPage';

interface OutletContextType {
  currentUser: UserProfile | null;
}

export const ToolDetailPage: React.FC = () => {
  const { toolId } = useParams<{ toolId: string }>();
  const navigate = useNavigate();
  const { currentUser } = useOutletContext<OutletContextType>();

  // ★ 修正: useState を条件付きreturnの前に配置（React Hooks ルール準拠）
  const [tool, setTool] = useState<Tool | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  // ★ 修正: fetchTool を useCallback で安定化
  const fetchTool = useCallback(async (id: string) => {
    try {
      const { data, error } = await supabase
        .from('tools')
        .select('*')
        .eq('tool_id', id)
        .single();

      if (error) throw error;
      setTool(data);
    } catch (err) {
      console.error('Error fetching tool:', err);
      setError('ツールが見つかりませんでした');
    } finally {
      setIsLoading(false);
    }
  }, []);

  // ★ 修正: fetchTool を依存配列に追加
  useEffect(() => {
    if (toolId) {
      fetchTool(toolId);
    }
  }, [toolId, fetchTool]);

  const handleBack = () => {
    navigate('/tools');
  };

  // ★ 修正: Navigate を hooks の後に配置（React Hooks ルール準拠）
  if (toolId === 'pptx-generator') {
    return <Navigate to="/pptx-generator" replace />;
  }

  if (isLoading) {
    return (
      <div className="h-full flex items-center justify-center">
        <Loader2 size={32} className="text-indigo-600 animate-spin" />
      </div>
    );
  }

  if (error || !tool) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8">
        <Wrench size={48} className="text-gray-300 mb-4" />
        <p className="text-gray-500 mb-4">{error || 'ツールが見つかりませんでした'}</p>
        <button
          onClick={handleBack}
          className="flex items-center gap-2 text-indigo-600 hover:text-indigo-700"
        >
          <ArrowLeft size={20} />
          ツール一覧に戻る
        </button>
      </div>
    );
  }

  // =============================================
  // ツール固有のページを表示
  // =============================================

  // LLMO簡易言及率調査
  if (tool.tool_id === 'llmo-mention-survey' && currentUser) {
    return (
      <LlmoToolPage
        onBack={handleBack}
        currentUser={currentUser}
      />
    );
  }

  // PageSpeed Insights 調査
  if (tool.tool_id === 'pagespeed-insight' && currentUser) {
    return (
      <PageSpeedToolPage
        onBack={handleBack}
        currentUser={currentUser}
      />
    );
  }

  // サジェストキーワード取得
  if (tool.tool_id === 'suggest-keyword' && currentUser) {
    return (
      <SuggestKeywordToolPage
        onBack={handleBack}
        currentUser={currentUser}
      />
    );
  }

  // サイトURL取得
  if (tool.tool_id === 'site-url-fetcher' && currentUser) {
    return (
      <SiteUrlFetcherToolPage
        onBack={handleBack}
        currentUser={currentUser}
      />
    );
  }

  // 含有ドメイン集計
  if (tool.tool_id === 'domain-aggregator' && currentUser) {
    return (
      <DomainAggregatorToolPage
        onBack={handleBack}
        currentUser={currentUser}
      />
    );
  }

  // LLM回答生成
  if (tool.tool_id === 'llm-response-generator' && currentUser) {
    return (
      <LlmResponseGeneratorToolPage
        onBack={handleBack}
        currentUser={currentUser}
      />
    );
  }

  // インタビューシミュレーター
  if (tool.tool_id === 'interview-simulator' && currentUser) {
    return (
      <InterviewSimulatorToolPage
        onBack={handleBack}
        currentUser={currentUser}
      />
    );
  }

  // キーワードからプロンプト生成
  if (tool.tool_id === 'keyword-to-prompt' && currentUser) {
    return (
      <KeywordToPromptToolPage
        onBack={handleBack}
        currentUser={currentUser}
      />
    );
  }

  // =============================================
  // デフォルトのツール詳細ページ
  // =============================================

  return (
    <div className="h-full overflow-y-auto p-4 md:p-8 bg-[#f3f4f6]">
      <div className="max-w-4xl mx-auto">

        {/* 戻るボタン */}
        <button
          onClick={handleBack}
          className="flex items-center gap-2 text-gray-500 hover:text-gray-700 mb-6 transition-colors"
        >
          <ArrowLeft size={20} />
          <span>ツール一覧に戻る</span>
        </button>

        {/* ツール情報 */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6 md:p-8">
          <h1 className="text-2xl md:text-3xl font-bold text-gray-900 mb-4">
            {tool.name}
          </h1>

          <p className="text-gray-600 mb-6">
            {tool.description || '説明はありません'}
          </p>

          {/* タグ */}
          <div className="space-y-3 mb-8">
            {tool.products.length > 0 && (
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm text-gray-500">プロダクト:</span>
                {tool.products.map(p => (
                  <span key={p} className="px-3 py-1 rounded-full text-xs font-semibold bg-blue-500 text-white">
                    {p}
                  </span>
                ))}
              </div>
            )}
            {tool.tasks.length > 0 && (
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm text-gray-500">業務:</span>
                {tool.tasks.map(t => (
                  <span key={t} className="px-3 py-1 rounded-full text-xs font-medium bg-gray-100 text-gray-600 border border-gray-200">
                    {t}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* ステータス */}
          <div className="p-4 bg-gray-50 rounded-lg">
            <p className="text-sm text-gray-500">
              ステータス:
              <span className={`ml-2 font-medium ${
                tool.status === 'active' ? 'text-green-600' :
                tool.status === 'development' ? 'text-amber-600' :
                'text-red-600'
              }`}>
                {tool.status === 'active' ? '利用可能' :
                 tool.status === 'development' ? '開発中' :
                 'メンテナンス中'}
              </span>
            </p>
          </div>

          {/* 今後ここにツール固有の機能を追加 */}
          <div className="mt-8 p-6 bg-indigo-50 rounded-lg text-center">
            <p className="text-indigo-600">
              このツールの詳細機能は準備中です
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
