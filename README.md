# Churrería OS 2.0

PDV instalável para Android e iPhone. Operação em português do Brasil, valores em centavos e datas de caixa em America/Sao_Paulo. Cada uma das sete unidades tem equipe, catálogo, caixas, turnos e relatórios próprios. A administração tem visão consolidada.

## Executar e testar

Requisitos locais: Node.js 22, npm e Java 21. Para testes de navegador, instale Chromium e WebKit com as dependências recomendadas pelo Playwright.

```sh
npm ci
npm ci --prefix functions
npm test
npx playwright install --with-deps chromium webkit
TEST_WEBKIT=1 npm run test:integration
```

O teste integrado usa Auth, Firestore, Functions e Hosting em emuladores descartáveis. Para experimentar manualmente, execute a primeira linha abaixo, mantenha o processo rodando e, em outro terminal, execute a última linha.

```sh
VITE_USE_EMULATORS=1 npm run build
npx firebase emulators:start --project demo-churreria-os --only auth,firestore,functions,hosting
npm run demo:seed
```

No computador que roda os emuladores, abra `http://127.0.0.1:5000`. Use `admin@churreria.test` ou `caixa@churreria.test` com senha `Demo-Churros-2026!`. Essas contas funcionam exclusivamente no emulador. A segunda conta tem acesso somente à Unidade 01.

## Ativação em um projeto Firebase exclusivo da versão 2

1. Selecione o projeto Firebase da empresa dedicado à versão 2. Habilite Authentication por e-mail e senha, Firestore em modo nativo e Hosting. Cloud Functions de segunda geração e Cloud Scheduler exigem faturamento habilitado. Configure a localização de Firestore antes da primeira gravação. As funções usam `southamerica-east1`.
2. Em Firebase Authentication, crie a primeira conta administrativa e inclua o domínio do Hosting na lista de domínios autorizados. Use identidade da equipe ou CI e Application Default Credentials para o provisionamento. Guarde segredos fora do repositório.
3. Provisione as sete unidades com os nomes reais. O script é transacional, cria apenas os documentos ausentes e exige confirmação explícita do projeto. O catálogo real é definido no painel.

```sh
export FIREBASE_PROJECT_ID="ID_DO_PROJETO_V2"
export CONFIRM_V2_PROJECT="$FIREBASE_PROJECT_ID"
export ADMIN_EMAIL="EMAIL_DA_CONTA_EXISTENTE"
export STORE_NAMES_JSON='["Unidade A","Unidade B","Unidade C","Unidade D","Unidade E","Unidade F","Unidade G"]'
node functions/seed.mjs
npm run build
npx firebase deploy --project "$FIREBASE_PROJECT_ID" --only firestore,functions,hosting
```

4. No painel, revise catálogos e cadastre os caixas necessários. Crie as contas dos operadores no Firebase Authentication e vincule cada conta às unidades permitidas pela aba Equipe. Instale o aplicativo antes de abrir o primeiro turno. Use a opção de instalar aplicativo do Chrome no Android e **Compartilhar → Adicionar à Tela de Início** no Safari do iPhone. Abra o turno online no aplicativo instalado e registre a contagem inicial de estoque. Confirme o fluxo em tablet Android, celular Android e iPhone antes da entrada em operação. Para trocar de aparelho, sincronize o fechamento e desvincule o caixa no painel.
5. Habilite backups programados do Firestore conforme a retenção aprovada pela empresa. Restrinja IAM da conta de runtime aos serviços usados e preserve o acesso ao Cloud Logging para acompanhar falhas de agendamento e sincronização. A publicação de relatórios é registrada no Firestore e consultada no painel.

A configuração web pública é lida de `/__/firebase/init.json` quando servido por Firebase Hosting, e fica disponível localmente para a inicialização offline. Em outro ambiente HTTPS, use os campos públicos que constam em `.env.example`. Reconstrua o bundle sem `VITE_USE_EMULATORS` para produção. Os dados, credenciais e catálogo em uso no sistema anterior ficam fora do provisionamento.

## Operação e integridade

- O primeiro acesso, a abertura de turno e o painel administrativo exigem internet. Em um turno já aberto, carrinho, vendas, contagem, suprimentos, sangrias, estornos e solicitação de fechamento ficam em IndexedDB. O aplicativo só exibe a confirmação local depois que a transação de armazenamento é concluída.
- Cada pedido recebe seu identificador ao ganhar o primeiro item. Sequência, venda, baixa de estoque e limpeza do pedido são gravadas na mesma transação local. Uma venda repetida usa o mesmo identificador e recebe o comprovante anterior. Uma alteração de conteúdo ou sequência é recusada. Uma caixa ocupa um aparelho por vez e o turno fica associado à conta que o abriu.
- Todas as gravações passam por Cloud Functions. As regras do Firestore recusam acesso direto dos clientes. As funções verificam a conta, a unidade, o vínculo e o catálogo do turno. O recebimento de uma operação grava o lançamento, atualiza os acumulados e, no fechamento, libera o caixa na mesma transação Firestore.
- Venda em dinheiro, Pix, débito, crédito e pagamento misto são registros de recebimentos efetuados fora do aplicativo. Estornos registram motivo, operador, venda original e devolução opcional ao estoque. O aplicativo não executa cobranças, reembolsos bancários ou emissão fiscal.
- Ao voltar a conexão ou reabrir o aplicativo, mantenha-o visível até a fila zerar. A fila pode ser reenviada manualmente. Se o estado mostrar bloqueio, conserve o aparelho e exporte a fila para análise da administração. O arquivo contém operações financeiras: envie por um canal interno autorizado. Autoexportação ou importação por usuários não está habilitada. A exclusão de dados do navegador, remoção do aplicativo ou perda física do aparelho pode eliminar vendas ainda sem cópia no servidor.
- O fechamento registra dinheiro esperado, contagem, diferença e justificativa. Um turno pertence ao dia em que foi aberto, mesmo quando termina após a meia-noite. As operações pendentes são processadas antes do fechamento. O relatório fica disponível no painel com exportação CSV. O Cloud Scheduler publica o dia anterior às 03h20 de São Paulo. Qualquer operação tardia atualiza a revisão do mesmo relatório. O painel identifica relatórios que ainda têm turnos abertos.

## Arquivos

- `src/` contém interface, PWA, fila local e cliente Firebase.
- `functions/` contém validação, transações, administração, provisionamento e relatórios.
- `test/` contém os testes de domínio, IndexedDB, integração Firebase e navegadores.
