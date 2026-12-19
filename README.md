# CapSafe — verificação de capacete de segurança com visão computacional

Aplicativo Android que analisa imagens no próprio dispositivo para identificar pessoas, capacetes e cabeças sem capacete, registra o histórico das inspeções e sincroniza os resultados com uma API REST.

O projeto foi desenvolvido como trabalho acadêmico na UniRV e funciona como protótipo full-stack: a inferência acontece localmente com um modelo YOLOv8 exportado para ONNX, enquanto o backend armazena sessões e caixas delimitadoras para consulta posterior.

## Problema

Em ambientes de trabalho, conferir manualmente o uso de equipamentos de proteção individual (EPI) pode ser repetitivo e difícil de registrar. O CapSafe explora como a visão computacional em um celular pode apoiar essa verificação, destacando visualmente as detecções e mantendo um histórico estruturado de cada análise.

Ele não substitui procedimentos formais de segurança do trabalho nem uma avaliação humana: é uma ferramenta de apoio e um protótipo acadêmico.

## Funcionalidades

- Captura de imagem pela câmera ou seleção pela galeria.
- Inferência local com YOLOv8/ONNX, sem enviar a imagem para um serviço de nuvem.
- Ajuste do limiar de confiança e filtro das classes exibidas.
- Caixas delimitadoras coloridas por categoria:
  - verde para capacete;
  - vermelho para cabeça sem capacete;
  - âmbar para pessoa.
- Cálculo de largura, altura, centroide e área de cada caixa na resolução original.
- Histórico local das sessões e tela de detalhes.
- Envio automático dos metadados da inferência para o backend.
- Sessões pendentes podem ser reenviadas quando o servidor voltar a ficar acessível.
- Importação do histórico armazenado no servidor.
- Estatísticas agregadas no backend por classe e modelo.

## Arquitetura

```text
Câmera / galeria
       │
       ▼
Android (Kotlin + Jetpack Compose)
  ├─ pré-processamento: letterbox 640×640 e tensor CHW normalizado
  ├─ ONNX Runtime: inferência YOLOv8 no dispositivo
  ├─ pós-processamento: confiança, filtro de classes e NMS
  ├─ Room: histórico local e sessões pendentes
  └─ Retrofit: sincronização dos metadados
       │
       ▼
Backend Node.js + Express
  ├─ validação do payload
  ├─ sessões e caixas em relação 1:N
  └─ persistência em arquivo JSON
```

### Organização do código

```text
.
├── app/
│   └── src/main/
│       ├── assets/                 # labels.txt; best.onnx é adicionado localmente
│       └── java/br/unirv/capsafe/
│           ├── data/               # modelos, Room, Retrofit e repositório
│           ├── inference/          # pipeline ONNX, NMS e anotação visual
│           ├── navigation/
│           ├── ui/                 # telas Compose e ViewModels
│           └── util/
└── backend/
    ├── lib/                        # regras puras de validação e agregação
    ├── test/                       # testes automatizados do domínio
    └── server.js                   # API REST Express
```

## Stack

| Área | Tecnologias |
|---|---|
| Android | Kotlin, Jetpack Compose, Material 3, Navigation Compose |
| Arquitetura mobile | MVVM, Repository, Coroutines e StateFlow |
| Visão computacional | YOLOv8, ONNX Runtime Android e Non-Maximum Suppression (NMS) |
| Persistência local | Room |
| Rede | Retrofit, OkHttp e Gson |
| Backend | Node.js e Express |
| Testes do backend | Node.js Test Runner (`node:test`) |

## Como executar

### Pré-requisitos

- Android Studio com JDK 17.
- Android SDK 34.
- Emulador ou dispositivo com Android 8.0 (API 26) ou superior.
- Node.js para executar o backend e os testes de domínio.
- Um modelo YOLOv8 exportado para ONNX e compatível com os rótulos do projeto.

### 1. Backend

```bash
cd backend
npm install
npm start
```

Por padrão, a API fica disponível em `http://localhost:3030`. A porta pode ser alterada pela variável de ambiente `PORT`.

### 2. Modelo ONNX

O arquivo do modelo **não está versionado neste repositório**. Para usar o modelo embarcado, copie-o para:

```text
app/src/main/assets/best.onnx
```

Os rótulos em `app/src/main/assets/labels.txt` precisam estar exatamente na mesma ordem das classes usadas no treinamento. A configuração atual é:

```text
capacete
cabeca
pessoa
```

Como alternativa, o aplicativo permite selecionar um arquivo `.onnx` armazenado no dispositivo.

### 3. Aplicativo Android

1. Abra a raiz deste repositório no Android Studio.
2. Aguarde a sincronização do Gradle.
3. Adicione o modelo conforme a etapa anterior ou selecione-o pela interface.
4. Execute o módulo `app` em um emulador ou dispositivo.
5. Configure o endereço do backend no aplicativo:
   - emulador Android: `http://10.0.2.2:3030/`;
   - dispositivo físico na mesma rede: `http://<IP_DO_COMPUTADOR>:3030/`;
   - dispositivo físico via USB: execute `adb reverse tcp:3030 tcp:3030` e use `http://127.0.0.1:3030/`.

## API

| Método | Rota | Descrição |
|---|---|---|
| `POST` | `/api/inferencia` | Salva uma sessão e suas caixas delimitadoras |
| `GET` | `/api/inferencia/historico` | Lista o histórico, com filtros opcionais `limite` e `modelo` |
| `GET` | `/api/inferencia/:id` | Retorna uma sessão e suas caixas |
| `GET` | `/api/inferencia/:id/caixas` | Retorna apenas as caixas de uma sessão |
| `DELETE` | `/api/inferencia/:id` | Remove uma sessão e suas caixas |
| `GET` | `/api/stats` | Retorna estatísticas agregadas |
| `GET` | `/api/health` | Verifica se o serviço está respondendo |

Exemplo simplificado do payload enviado pelo aplicativo:

```json
{
  "id_sessao": "sessao_exemplo_001",
  "data_hora": "2026-09-18T23:06:00Z",
  "nome_modelo": "best.onnx",
  "tempo_execucao_ms": 850,
  "total_objetos": 1,
  "confianca_media": 0.9,
  "dimensao_imagem": {
    "largura_px": 1080,
    "altura_px": 1920
  },
  "caixas_delimitadoras": [
    {
      "id_caixa": 1,
      "rotulo_classe": "capacete",
      "confianca": 0.9,
      "largura_px": 120.5,
      "altura_px": 45,
      "centroide_x": 210.25,
      "centroide_y": 422.5,
      "area_px2": 5422.5
    }
  ]
}
```

## Testes

Os testes de domínio do backend não exigem Android SDK, emulador ou modelo ONNX:

```bash
node --test backend/test/inference-domain.test.js
```

Eles cobrem validação do payload, normalização de sessões e caixas, substituição de uma sessão reenviada, ordenação/filtro do histórico e estatísticas agregadas.

## Limitações conhecidas

- **Modelo não incluído:** o repositório não distribui `best.onnx`; é necessário fornecer um modelo compatível e respeitar a ordem dos rótulos.
- **Qualidade não medida publicamente:** não há neste repositório um relatório reproduzível de precisão, recall, mAP ou desempenho por dispositivo. Portanto, nenhuma métrica de qualidade é reivindicada aqui.
- **Dependência do treinamento:** resultados variam conforme dataset, iluminação, distância, oclusão, ângulo da câmera e limiar de confiança.
- **Backend de protótipo:** a persistência em JSON é simples para estudo e demonstração, mas não oferece autenticação, transações, controle de concorrência nem a robustez esperada de um banco de dados em produção.
- **Rede local:** os endereços de exemplo usam HTTP em rede local/emulador. Uma implantação real exigiria HTTPS, autenticação, autorização e políticas de retenção de dados.
- **Privacidade:** a inferência é local, mas os metadados das sessões são enviados ao backend configurado. Em uso real, seria necessário definir consentimento, finalidade e prazo de retenção.

## Equipe

Projeto acadêmico desenvolvido por **Felipe Martins** e **Maria Eduarda Costa Tolêdo**.

## English summary

CapSafe is an Android prototype that checks helmet use with on-device computer vision. It runs a YOLOv8 model exported to ONNX, draws bounding boxes for helmets, uncovered heads, and people, stores inspection history locally with Room, and syncs inference metadata to a Node.js/Express API. The model file is not included in this repository, and no accuracy or performance metrics are claimed without a reproducible evaluation report.
