import React, { useState, useRef, useEffect } from 'react';
import { Mic, Square, Play, RotateCcw, AlertCircle, CheckCircle2, BookOpen, Volume2, History, Trash2 } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { GoogleGenAI } from "@google/genai";

interface WordAnalysis {
  palavra_referencia: string | null;
  palavra_lida_transcrita: string | null;
  status: 'correta' | 'mal_pronunciada' | 'substituida' | 'omitida' | 'inserida';
  detalhes_erro: string | null;
  confianca_transcricao: number | null;
  inicio_audio_ms: number | null;
  fim_audio_ms: number | null;
}

interface EvaluationResult {
  texto_de_referencia_utilizado: string;
  transcricao_completa: string;
  analise_por_palavra: WordAnalysis[];
  resumo_erros: {
    total_palavras_referencia: number;
    total_palavras_lidas_corretas: number;
    total_erros: number;
    erros_por_tipo: {
      mal_pronunciada: number;
      substituida: number;
      omitida: number;
      inserida: number;
    };
  };
}

interface Stage {
  id: string;
  name: string;
  description: string;
  defaultText: string;
}

const STAGES: Stage[] = [
  { 
    id: 'common', 
    name: 'Common Words', 
    description: 'Basic vocabulary and high-frequency words.',
    defaultText: 'The sky is blue and the sun is bright.'
  },
  { 
    id: 'complex', 
    name: 'Complex Words', 
    description: 'Advanced vocabulary and multi-syllabic words.',
    defaultText: 'Extraordinary circumstances require immediate attention and sophisticated solutions.'
  },
  { 
    id: 'story', 
    name: 'Children\'s Story', 
    description: 'Connected text and narrative flow.',
    defaultText: 'Once upon a time, there was a small cat who loved to climb fences and chase butterflies in the garden.'
  }
];

export default function App() {
  const [currentStageIndex, setCurrentStageIndex] = useState(0);
  const [stageResults, setStageResults] = useState<(EvaluationResult | null)[]>([null, null, null]);
  const [isRecording, setIsRecording] = useState(false);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [referenceText, setReferenceText] = useState(STAGES[0].defaultText);
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [timer, setTimer] = useState(0);
  const [showFinalResult, setShowFinalResult] = useState(false);
  
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  const currentStage = STAGES[currentStageIndex];

  useEffect(() => {
    setReferenceText(currentStage.defaultText);
  }, [currentStageIndex]);

  useEffect(() => {
    if (isRecording) {
      timerRef.current = setInterval(() => {
        setTimer((prev) => prev + 1);
      }, 1000);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
      setTimer(0);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isRecording]);

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = () => {
        const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/wav' });
        setAudioBlob(audioBlob);
        setAudioUrl(URL.createObjectURL(audioBlob));
      };

      mediaRecorder.start();
      setIsRecording(true);
      setError(null);
    } catch (err) {
      console.error('Error accessing microphone:', err);
      setError('Microphone access denied or not available.');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      mediaRecorderRef.current.stream.getTracks().forEach(track => track.stop());
    }
  };

  const resetRecording = () => {
    setAudioBlob(null);
    setAudioUrl(null);
    setTimer(0);
    setError(null);
  };

  const evaluateReading = async () => {
    if (!audioBlob || !referenceText) return;

    setIsEvaluating(true);
    setError(null);

    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        throw new Error('GEMINI_API_KEY not found in environment');
      }

      const ai = new GoogleGenAI({ apiKey });
      
      const reader = new FileReader();
      reader.readAsDataURL(audioBlob);
      reader.onloadend = async () => {
        const base64Audio = (reader.result as string).split(',')[1];
        
        const prompt = `
          Você é um avaliador de proficiência em leitura de inglês para alunos do ensino fundamental 1. Sua principal tarefa é analisar gravações de áudio de crianças lendo e fornecer uma transcrição precisa, juntamente com uma análise detalhada dos erros de leitura.

          Input:
          1. Arquivo de áudio (incluído na mensagem).
          2. Texto de Referência: "${referenceText}"

          Instruções para a Análise:
          1. Transcrição Precisa: Transcreva o áudio lido pelo aluno para texto em inglês (transcricao_completa) com a maior precisão possível.
          2. Comparação e Detecção de Erros:
             - Compare a transcricao_completa com o texto_de_referencia fornecido.
             - Identifique palavras que foram omitidas, substituídas (com a palavra lida e a palavra correta), inseridas ou mal pronunciadas de forma significativa.
             - Para palavras mal pronunciadas, tente inferir a intenção da criança e aponte a discrepância no campo detalhes_erro.
          3. Segmentação: A análise deve ser segmentada por palavra, indicando o tempo de início e fim (inicio_audio_ms, fim_audio_ms) de cada palavra falada, e a correspondência com a palavra de referência.
          4. Confiança: Forneça um nível de confiança para cada transcrição de palavra.
          5. Considerações: A fala de crianças pode ser menos clara. Seja robusto a variações de sotaque.

          Retorne obrigatoriamente um objeto JSON com esta estrutura exata:
          {
            "texto_de_referencia_utilizado": string,
            "transcricao_completa": string,
            "analise_por_palavra": [
              {
                "palavra_referencia": string | null,
                "palavra_lida_transcrita": string | null,
                "status": "correta" | "mal_pronunciada" | "substituida" | "omitida" | "inserida",
                "detalhes_erro": string | null,
                "confianca_transcricao": number | null,
                "inicio_audio_ms": number | null,
                "fim_audio_ms": number | null
              }
            ],
            "resumo_erros": {
              "total_palavras_referencia": number,
              "total_palavras_lidas_corretas": number,
              "total_erros": number,
              "erros_por_tipo": {
                "mal_pronunciada": number,
                "substituida": number,
                "omitida": number,
                "inserida": number
              }
            }
          }
        `;

        try {
          const response = await ai.models.generateContent({
            model: 'gemini-3-flash-preview',
            contents: [
              {
                parts: [
                  { text: prompt },
                  {
                    inlineData: {
                      mimeType: audioBlob.type || 'audio/wav',
                      data: base64Audio
                    }
                  }
                ]
              }
            ],
            config: {
              responseMimeType: 'application/json',
            }
          });

          const responseText = response.text;
          if (!responseText) throw new Error("No response from AI");
          const evaluation = JSON.parse(responseText);
          
          const newResults = [...stageResults];
          newResults[currentStageIndex] = evaluation;
          setStageResults(newResults);
          
          // Reset recording for next possible stage
          setAudioBlob(null);
          setAudioUrl(null);
          
        } catch (err: any) {
          console.error('Gemini API Error:', err);
          setError(err.message || 'AI evaluation failed.');
        } finally {
          setIsEvaluating(false);
        }
      };
    } catch (err: any) {
      console.error('Error:', err);
      setError(err.message || 'An error occurred during evaluation.');
      setIsEvaluating(false);
    }
  };

  const handleNextStage = () => {
    if (currentStageIndex < STAGES.length - 1) {
      setCurrentStageIndex(currentStageIndex + 1);
    } else {
      setShowFinalResult(true);
    }
  };

  const handlePreviousStage = () => {
    if (currentStageIndex > 0) {
      setCurrentStageIndex(currentStageIndex - 1);
      setShowFinalResult(false);
    }
  };

  const resetAll = () => {
    setCurrentStageIndex(0);
    setStageResults([null, null, null]);
    setShowFinalResult(false);
    setAudioBlob(null);
    setAudioUrl(null);
    setError(null);
  };

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'correta': return 'text-emerald-600 bg-emerald-50 border-emerald-100';
      case 'mal_pronunciada': return 'text-amber-600 bg-amber-50 border-amber-100';
      case 'substituida': return 'text-orange-600 bg-orange-50 border-orange-100';
      case 'omitida': return 'text-rose-600 bg-rose-50 border-rose-100';
      case 'inserida': return 'text-blue-600 bg-blue-50 border-blue-100';
      default: return 'text-slate-600 bg-slate-50 border-slate-100';
    }
  };

  const calculateFinalClassification = () => {
    const validResults = stageResults.filter((r): r is EvaluationResult => r !== null);
    if (validResults.length === 0) return "Não Classificado";

    const totalWords = validResults.reduce((acc, r) => acc + r.resumo_erros.total_palavras_referencia, 0);
    const totalCorrect = validResults.reduce((acc, r) => acc + r.resumo_erros.total_palavras_lidas_corretas, 0);
    const totalErrors = validResults.reduce((acc, r) => acc + r.resumo_erros.total_erros, 0);
    
    const errorsByType = {
      mal_pronunciada: validResults.reduce((acc, r) => acc + r.resumo_erros.erros_por_tipo.mal_pronunciada, 0),
      substituida: validResults.reduce((acc, r) => acc + r.resumo_erros.erros_por_tipo.substituida, 0),
      omitida: validResults.reduce((acc, r) => acc + r.resumo_erros.erros_por_tipo.omitida, 0),
      inserida: validResults.reduce((acc, r) => acc + r.resumo_erros.erros_por_tipo.inserida, 0),
    };

    if (totalWords === 0) return "Não Classificado";

    const precisaoPercentual = (totalCorrect / totalWords) * 100;
    const pontuacaoGravidade = 
      (errorsByType.omitida * 2.0) + 
      (errorsByType.substituida * 1.5) + 
      (errorsByType.mal_pronunciada * 1.0) + 
      (errorsByType.inserida * 0.5);
    
    const percentualGravidade = (pontuacaoGravidade / totalWords) * 100;
    const somaOmitidaSubstituida = errorsByType.omitida + errorsByType.substituida;
    const ratioOmitidaSubstituida = totalErrors > 0 ? (somaOmitidaSubstituida / totalErrors) : 0;

    if (precisaoPercentual < 50 || percentualGravidade > 30 || (totalErrors > 0 && ratioOmitidaSubstituida > 0.6)) {
      return "Iniciante";
    }

    if ((precisaoPercentual >= 50 && precisaoPercentual < 75) || (percentualGravidade > 15 && percentualGravidade <= 30) || (totalErrors > 0 && ratioOmitidaSubstituida > 0.4)) {
      return "Básico";
    }

    if (precisaoPercentual >= 75 && precisaoPercentual < 90 && percentualGravidade <= 15 && (errorsByType.mal_pronunciada > somaOmitidaSubstituida)) {
      return "Intermediário";
    }

    if (precisaoPercentual >= 90 && percentualGravidade <= 5 && totalErrors <= (totalWords * 0.1)) {
      return "Fluente";
    }

    return "Não Classificado";
  };

  const getLevelColor = (level: string) => {
    if (level.includes("Iniciante")) return "bg-rose-500 text-white shadow-rose-200";
    if (level.includes("Básico")) return "bg-orange-500 text-white shadow-orange-200";
    if (level.includes("Intermediário")) return "bg-amber-500 text-white shadow-amber-200";
    if (level.includes("Fluente")) return "bg-emerald-500 text-white shadow-emerald-200";
    return "bg-slate-500 text-white";
  };

  return (
    <div className="min-h-screen bg-[#F5F5F0] text-[#1A1A1A] font-sans">
      {/* Header */}
      <div className="w-full px-4 sm:px-6 lg:px-8 h-24 flex items-center justify-between bg-white border-b border-slate-200 print:hidden">
        <div className="flex items-center w-40">
          <img alt="Prefeitura de São Caetano do Sul" referrerPolicy="no-referrer" src="/saocs.png" style={{ height: '85px', width: 'auto', objectFit: 'contain' }} />
        </div>
        <div className="flex flex-col justify-center flex-1 px-4 text-center">
          <div className="inline-flex flex-col items-center">
            <p style={{ fontFamily: 'sans-serif', fontSize: '14px', color: 'rgb(100, 116, 139)', letterSpacing: '1px', margin: '0px', fontWeight: 600 }}>LITERACY INTERVENTION & READING ASSESSMENT VOICE AI</p>
            <h1 style={{ fontFamily: 'sans-serif', fontSize: '28px', fontWeight: 'bold', color: 'rgb(30, 41, 59)', margin: '0px', lineHeight: 1.2 }}>Trails School - Excelência em Ensino Bilingue</h1>
            <p style={{ fontFamily: 'sans-serif', fontSize: '16px', color: 'rgb(71, 85, 105)', margin: '4px 0px 0px' }}>LIRA Voice AI — Avaliação Bilíngue de Fluência em Leitura</p>
          </div>
        </div>
        <div className="flex items-center justify-end w-48">
          <img alt="Logo ALTHEA" referrerPolicy="no-referrer" src="/logoalthea.png" style={{ height: '130px', width: 'auto', objectFit: 'contain' }} />
        </div>
      </div>

      <main className="max-w-4xl mx-auto px-4 pb-20 mt-8">
        {/* Stage Navigation Header */}
        <div className="flex items-center justify-between mb-8 overflow-x-auto pb-4 gap-4 no-scrollbar">
          {STAGES.map((stage, idx) => {
            const isCompleted = stageResults[idx] !== null;
            const isActive = currentStageIndex === idx && !showFinalResult;
            return (
              <button
                key={stage.id}
                onClick={() => {
                  setCurrentStageIndex(idx);
                  setShowFinalResult(false);
                }}
                className={`flex-1 min-w-[140px] p-4 rounded-2xl border transition-all text-left ${
                  isActive 
                    ? 'border-[#5A5A40] bg-[#5A5A40] text-white shadow-lg' 
                    : isCompleted 
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800' 
                      : 'border-black/5 bg-white text-slate-400'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[10px] font-black uppercase tracking-widest opacity-60">Etapa {idx + 1}</span>
                  {isCompleted && <CheckCircle2 size={14} />}
                </div>
                <p className="text-sm font-bold truncate">{stage.name}</p>
              </button>
            );
          })}
          <button
            onClick={() => stageResults.every(r => r !== null) && setShowFinalResult(true)}
            disabled={!stageResults.every(r => r !== null)}
            className={`flex-1 min-w-[140px] p-4 rounded-2xl border transition-all text-left ${
              showFinalResult 
                ? 'border-emerald-600 bg-emerald-600 text-white shadow-lg' 
                : 'border-black/5 bg-white text-slate-400 disabled:opacity-50'
            }`}
          >
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] font-black uppercase tracking-widest opacity-60">Final</span>
            </div>
            <p className="text-sm font-bold">Classificação</p>
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          
          {/* Main Content Area */}
          <div className="lg:col-span-12 space-y-8">
            {!showFinalResult ? (
              <>
                <motion.section 
                  key={currentStage.id + 'input'}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="bg-white rounded-[32px] p-8 shadow-sm border border-black/5"
                >
                  <div className="mb-4">
                    <h3 className="text-xl font-serif font-bold mb-1">{currentStage.name}</h3>
                    <p className="text-sm text-slate-500">{currentStage.description}</p>
                  </div>
                  <div className="flex items-center justify-between mb-4 mt-6">
                    <label className="text-xs font-bold uppercase tracking-widest text-[#5A5A40]">Reference Text</label>
                    <button 
                      onClick={() => setReferenceText('')}
                      className="p-2 hover:bg-rose-50 text-rose-600 rounded-lg transition-colors"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                  <textarea
                    value={referenceText}
                    onChange={(e) => setReferenceText(e.target.value)}
                    className="w-full h-32 p-4 bg-[#F9F9F7] border border-[#1A1A1A]/10 rounded-2xl focus:outline-none focus:ring-2 focus:ring-[#5A5A40]/20 transition-all font-serif text-lg leading-relaxed resize-none"
                  />
                </motion.section>

                <motion.section 
                  key={currentStage.id + 'recorder'}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.1 }}
                  className="bg-white rounded-[32px] p-8 shadow-sm border border-black/5 flex flex-col items-center justify-center min-h-[300px] relative overflow-hidden"
                >
                  <div className="mb-8 text-center">
                    {isRecording ? (
                      <div className="flex flex-col items-center gap-2">
                        <div className="w-4 h-4 bg-rose-500 rounded-full animate-ping mb-2" />
                        <span className="text-4xl font-mono font-medium tracking-tighter">{formatTime(timer)}</span>
                        <p className="text-sm font-medium text-slate-500">Gravando áudio do aluno...</p>
                      </div>
                    ) : audioUrl ? (
                      <div className="flex flex-col items-center gap-4">
                        <div className="bg-[#F9F9F7] p-6 rounded-2xl border border-black/5 w-full max-w-sm">
                          <audio src={audioUrl} controls className="w-full h-10" />
                        </div>
                        <p className="text-sm font-medium text-slate-500">Áudio pronto para análise</p>
                      </div>
                    ) : stageResults[currentStageIndex] ? (
                      <div className="flex flex-col items-center gap-4">
                        <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center">
                          <CheckCircle2 size={32} />
                        </div>
                        <p className="text-sm font-medium text-slate-500">Etapa concluída. Analisado com sucesso.</p>
                        <button 
                          onClick={() => {
                            const newResults = [...stageResults];
                            newResults[currentStageIndex] = null;
                            setStageResults(newResults);
                          }}
                          className="text-xs font-bold text-rose-500 uppercase tracking-widest hover:underline"
                        >
                          Refazer esta etapa
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center gap-4">
                        <div className="w-20 h-20 bg-[#F9F9F7] rounded-full flex items-center justify-center text-[#5A5A40]/30">
                          <Volume2 size={40} />
                        </div>
                        <p className="text-sm font-bold uppercase tracking-widest text-slate-400">Pressione para iniciar a leitura</p>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-4">
                    {!isRecording && !audioUrl && !stageResults[currentStageIndex] ? (
                      <button
                        onClick={startRecording}
                        className="w-20 h-20 bg-[#5A5A40] text-white rounded-full flex items-center justify-center hover:scale-105 transition-transform shadow-xl shadow-[#5A5A40]/20 group"
                      >
                        <Mic size={32} className="group-hover:scale-110 transition-transform" />
                      </button>
                    ) : isRecording ? (
                      <button
                        onClick={stopRecording}
                        className="w-20 h-20 bg-rose-500 text-white rounded-full flex items-center justify-center hover:scale-105 transition-transform shadow-xl shadow-rose-500/20 group"
                      >
                        <Square size={32} className="group-hover:scale-110 transition-transform" />
                      </button>
                    ) : audioUrl ? (
                      <div className="flex gap-4">
                        <button
                          onClick={resetRecording}
                          className="px-6 py-3 border border-[#1A1A1A]/10 rounded-full flex items-center gap-2 text-sm font-bold uppercase tracking-widest hover:bg-[#F9F9F7] transition-colors"
                        >
                          <RotateCcw size={18} />
                          Descartar
                        </button>
                        <button
                          onClick={evaluateReading}
                          disabled={isEvaluating}
                          className="px-10 py-3 bg-[#5A5A40] text-white rounded-full flex items-center gap-2 text-sm font-bold uppercase tracking-widest hover:scale-105 transition-all shadow-xl shadow-[#5A5A40]/20 disabled:opacity-50 disabled:scale-100"
                        >
                          {isEvaluating ? (
                            <>
                              <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                              Analisando...
                            </>
                          ) : (
                            <>
                              <Play size={18} fill="currentColor" />
                              Analisar Leitura
                            </>
                          )}
                        </button>
                      </div>
                    ) : (
                      <div className="flex gap-4">
                        <button
                          onClick={handleNextStage}
                          className="px-10 py-4 bg-[#5A5A40] text-white rounded-full flex items-center gap-2 text-sm font-bold uppercase tracking-widest hover:scale-105 transition-all shadow-xl"
                        >
                          {currentStageIndex === STAGES.length - 1 ? 'Ver Resultado Final' : 'Próxima Etapa'}
                        </button>
                      </div>
                    )}
                  </div>
                </motion.section>

                {/* Individual Stage Result (if exists) */}
                {stageResults[currentStageIndex] && (
                  <motion.div 
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="space-y-6"
                  >
                    <div className="bg-white rounded-[32px] p-8 shadow-sm border border-black/5">
                      <div className="flex items-center justify-between mb-8">
                        <h3 className="text-xs font-bold uppercase tracking-widest text-[#5A5A40]">Análise da Etapa</h3>
                        <div className="flex items-center gap-4">
                          <div className="text-right">
                             <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Precisão</p>
                             <p className="text-xl font-mono">
                               {Math.round((stageResults[currentStageIndex]!.resumo_erros.total_palavras_lidas_corretas / stageResults[currentStageIndex]!.resumo_erros.total_palavras_referencia) * 100)}%
                             </p>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-3 leading-relaxed mb-8">
                        {stageResults[currentStageIndex]!.analise_por_palavra.map((word, idx) => (
                          <div 
                            key={idx} 
                            className={`group relative px-2 py-1 rounded-lg border cursor-help transition-all ${getStatusColor(word.status)}`}
                          >
                            <span className="text-lg font-serif">
                              {word.palavra_referencia || word.palavra_lida_transcrita}
                            </span>
                            <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-48 bg-[#1A1A1A] text-white p-3 rounded-xl text-xs opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all z-10 shadow-xl pointer-events-none">
                              <p className="font-bold mb-1 opacity-50 uppercase text-[8px]">{word.status}</p>
                              <p>{word.detalhes_erro || 'Palavra lida corretamente'}</p>
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="bg-[#F9F9F7] p-6 rounded-2xl border border-black/5">
                        <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-2">Transcrição Detectada</p>
                        <p className="font-serif italic text-slate-600">"{stageResults[currentStageIndex]!.transcricao_completa}"</p>
                      </div>
                    </div>
                  </motion.div>
                )}
              </>
            ) : (
              // Final Consolidated Result View
              <motion.div 
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="space-y-8"
              >
                {/* Level Display */}
                <div 
                  className={`p-12 rounded-[48px] shadow-2xl flex flex-col items-center justify-center text-center gap-6 ${getLevelColor(calculateFinalClassification())}`}
                >
                  <div className="w-24 h-24 bg-white/20 rounded-full flex items-center justify-center backdrop-blur-md">
                    <CheckCircle2 size={56} />
                  </div>
                  <div>
                    <p className="text-sm font-black uppercase tracking-[0.4em] opacity-80 mb-3">Nível de Proficiência Consolidado</p>
                    <h2 className="text-6xl font-serif font-bold tracking-tight mb-4">{calculateFinalClassification()}</h2>
                    <p className="max-w-md text-white/80 leading-relaxed font-medium">
                      O aluno completou todas as 3 etapas de avaliação bilingue. O sistema LIRA Voice AI calculou este nível com base em precisão, fluência e gravidade dos erros detectados.
                    </p>
                  </div>
                  <button 
                    onClick={resetAll}
                    className="mt-4 px-8 py-3 bg-white text-slate-900 rounded-full font-bold uppercase tracking-widest text-xs hover:opacity-90 transition-all shadow-lg"
                  >
                    Iniciar Nova Avaliação
                  </button>
                </div>

                {/* Consolidated metrics */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  {stageResults.map((res, idx) => (
                    <div key={idx} className="bg-white p-8 rounded-[32px] border border-black/5 shadow-sm">
                      <h4 className="text-xs font-black uppercase tracking-widest text-[#5A5A40] mb-4">Etapa {idx + 1}: {STAGES[idx].name}</h4>
                      <div className="space-y-4">
                        <div className="flex justify-between items-center">
                          <span className="text-sm text-slate-500 font-medium">Precisão</span>
                          <span className="text-lg font-mono font-bold">
                            {res ? Math.round((res.resumo_erros.total_palavras_lidas_corretas / res.resumo_erros.total_palavras_referencia) * 100) : 0}%
                          </span>
                        </div>
                        <div className="flex justify-between items-center">
                          <span className="text-sm text-slate-500 font-medium">Erros Totais</span>
                          <span className="text-lg font-mono font-bold text-rose-500">{res?.resumo_erros.total_erros || 0}</span>
                        </div>
                        <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                          <div 
                            className="bg-emerald-500 h-full transition-all duration-1000" 
                            style={{ width: `${res ? (res.resumo_erros.total_palavras_lidas_corretas / res.resumo_erros.total_palavras_referencia) * 100 : 0}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Disclaimer / Info */}
                <div className="bg-white/50 border border-black/5 rounded-[32px] p-8 text-center">
                   <p className="text-xs text-slate-400 font-medium max-w-lg mx-auto">
                     Esta classificação é gerada automaticamente por inteligência artificial baseada em parâmetros pedagógicos. Recomendamos a revisão dos educadores para intervenções específicas.
                   </p>
                </div>
              </motion.div>
            )}
          </div>
        </div>

        {/* Floating Error Bar */}
        <AnimatePresence>
          {error && (
            <motion.div 
              initial={{ opacity: 0, y: 50 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 50 }}
              className="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 w-full max-w-md px-4"
            >
              <div className="bg-rose-600 text-white p-4 rounded-2xl shadow-2xl flex items-center gap-3">
                <AlertCircle size={20} />
                <p className="text-sm font-bold flex-1">{error}</p>
                <button onClick={() => setError(null)} className="p-1 hover:bg-white/20 rounded">
                  <RotateCcw size={16} />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Footer Branding */}
      <div className="container mx-auto px-6 lg:px-8 pb-12 grid grid-cols-1 md:grid-cols-[1fr_2fr_1fr] gap-8 items-center mt-12 print:hidden">
        <div className="flex items-center justify-center md:justify-start">
          <img alt="Altbit Logo" className="h-14 w-auto object-contain opacity-90 hover:opacity-100 transition-opacity" referrerPolicy="no-referrer" src="/logoaltbit.jpeg" />
        </div>
        <div className="text-center space-y-3 max-w-md mx-auto">
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-[0.1em] leading-relaxed">LIRA Voice AI: Artificial Intelligence for Bilingual Reading Assessment and Pedagogical Intervention.</p>
          <div className="h-px w-12 bg-gray-200 mx-auto"></div>
          <p className="text-[10px] font-black text-gray-500 uppercase tracking-[0.2em]">Developed by HENRIQUE MORAIS © 2026 - vPlus</p>
        </div>
        <div className="flex items-center justify-center md:justify-end">
          <img alt="HCC Logo" className="h-10 w-auto opacity-70 hover:opacity-100 transition-opacity grayscale hover:grayscale-0" src="/logo_empresa.png" />
        </div>
      </div>
    </div>
  );
}
