# Agendador de stories

A área **Agendar stories** usa o servidor e o PostgreSQL existentes. Publica imagens prontas nas redes autorizadas, em horários de Brasília, durante o período escolhido. A programação começa pausada.

## Preparar as contas

### Instagram direto, sem Página do Facebook

Na área Agendar stories, escolha **Instagram direto · sem Página**. Use o **ID do app do Instagram** e a **chave secreta do app do Instagram**, disponíveis em **API do Instagram → Configuração da API com login do Instagram** no painel da Meta. As credenciais gerais do aplicativo Facebook não são intercambiáveis com estas.

Cadastre a mesma URL de retorno abaixo nas configurações de login da empresa no Instagram e habilite `instagram_business_basic` e `instagram_business_content_publish`. Para acesso padrão, adicione a conta administrada ao aplicativo na Meta. Clique em **Conectar com Instagram**, autorize e confirme **Usar este Instagram** ao voltar. O servidor verifica que a conta é empresarial antes de aceitá-la para Stories.

Selecionar uma conta direta pausa a agenda, cancela preparações antigas e restringe a programação ao Instagram. O servidor também recusa tentativas de ativar Facebook nessa modalidade. Tokens são renovados quando há envio previsto, após sete dias desde a última renovação; não há serviço adicional. Após pausa prolongada ou revogação, pode ser necessário reconectar.

**Stories do perfil pessoal do Facebook não são suportados.** A opção Facebook publica exclusivamente nos stories de uma Página. Não há garantia de compartilhamento automático entre redes de publicações feitas pela API.

### Página do Facebook e Instagram vinculado

1. Entre na área com o login normal do Pombo-Correio; não há exigência de senha mestra.
2. Em **Preparar conexão com a Meta**, abra o painel de aplicativos da Meta com a conta que administra a Página.
3. Prepare um aplicativo com Facebook Login e acesso à publicação na Página e no Instagram empresarial vinculado. A Meta pode exigir configuração de negócio, revisão e verificação conforme o acesso solicitado pelo aplicativo.
4. Cadastre exatamente a URL de retorno mostrada na tela. Em produção, ela é `https://cadastro-de-clientes-production.up.railway.app/api/stories/meta/callback`.
5. Digite o ID e a chave secreta nos campos da área protegida. Não envie a chave em mensagens. Ela é cifrada no banco e não é devolvida ao navegador.
6. Clique em **Conectar com Facebook**, autorize as Páginas desejadas e, ao voltar, selecione **Usar esta Página**.
7. Envie as artes, confira o período, os horários e as redes, salve a programação pausada e, quando estiver pronta, ative as publicações.

Permissões solicitadas pelo fluxo: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic` e `instagram_content_publish`. A lista de Páginas e seus vínculos com Instagram é obtida da Meta. Apenas Instagram empresarial é habilitado para Stories.

O aplicativo precisa atender às exigências de privacidade, exclusão de dados, modo de operação e permissões mostradas no painel da Meta. Uma autorização real das contas é necessária antes do primeiro teste público. O código foi testado com respostas simuladas da Meta e banco local isolado, sem publicar nas redes reais.

## Biblioteca e programação

- JPG, PNG e WebP são convertidos no dispositivo para JPEG 1080 × 1920. A imagem inteira é preservada, com margens brancas quando necessário.
- Cada JPEG tem até 1 MB. A biblioteca tem até 200 artes e 12 MB no total para limitar armazenamento, tráfego e tamanho dos backups.
- Cada horário usa a mesma arte nas redes escolhidas. O sorteio é equilibrado por programação e evita artes consecutivas iguais quando há mais de uma ativa.
- O sorteio fica salvo. Reinicializações preservam a arte escolhida e a identificação de cada publicação.
- Salvar alterações ou mudar a biblioteca refaz os agendamentos ainda pendentes. O histórico de publicações permanece.
- Horários perdidos por mais de 15 minutos expiram. Não ocorre envio acumulado após indisponibilidade prolongada.
- Pausar e desconectar impedem novos envios. A programação encerra ao final do período informado.
- Falhas confirmadas podem ser repetidas por ação do operador. Uma tentativa sem confirmação fica como **Sem confirmação** até consulta à Meta, evitando duplicidade por repetição automática.

## Operação

O esquema é aditivo, nas tabelas `stories_config`, `stories_conexao`, `stories_artes` e `stories_publicacoes`. A inicialização de produção prepara essas tabelas junto da estrutura já existente. Ambientes com verificação de banco em somente leitura devem executar explicitamente `node scripts/migrar-stories.js` a partir de `backend` antes de iniciar o servidor.

As credenciais são cifradas com AES-256-GCM e chave derivada de `JWT_SECRET`. Após trocar esse segredo ou restaurar em ambiente com outro segredo, reconecte as contas. A área usa a autenticação normal do programa, sem segunda senha e sem sessão administrativa separada. As rotas continuam protegidas pelo login, e tokens e chaves da Meta não são devolvidos ao navegador.

O cron executa no mesmo processo existente, a cada minuto. Há trava PostgreSQL entre instâncias e alterações administrativas. Em `NODE_ENV=test`, o cron de publicação não inicia. Os testes chamam o ciclo explicitamente com um cliente Meta simulado.

As artes são servidas por URLs públicas de identificação aleatória para que a Meta possa baixá-las. Use somente material destinado a publicação. A exclusão remove os bytes da biblioteca e impede seu acesso pela URL.

Os backups incluem programação, credenciais cifradas, biblioteca e histórico. Artes são lidas em lotes de duas para limitar memória. Quando o arquivo de artes é grande, segue em email separado do mesmo snapshot, preservando a entrega do backup de cadastros. Guarde os dois emails para restauração completa.

Configurações opcionais do servidor:

| Variável | Finalidade |
| --- | --- |
| `META_STORIES_APP_ID` e `META_STORIES_APP_SECRET` | Alternativa aos campos protegidos da interface |
| `META_STORIES_API_VERSION` | Versão Graph API, padrão `v27.0` |
| `STORIES_PUBLIC_BASE_URL` | URL pública da API, sem `/api`; padrão do servidor de produção atual |
| `STORIES_FRONTEND_URL` | Origem da interface após autorização, padrão `https://www.pombocorreio.shop` |

## Referências

- [Publicação no Instagram](https://developers.facebook.com/documentation/instagram-platform/content-publishing)
- [Fluxo de login da Meta](https://developers.facebook.com/documentation/facebook-login/guides/advanced/manual-flow)
- [Stories de Páginas](https://developers.facebook.com/docs/page-stories/)


## Bibliotecas Ao vivo e Fonadas

Cada horário sorteia uma arte ativa de cada área, gerando dois stories por rede, enviados em sequência (a Meta pode levar alguns minutos para processar). Áreas vazias não geram envio e a interface avisa quando falta uma delas. As artes existentes recebem Fonadas por compatibilidade; em Organizar artes é possível mudar a área. Os sorteios são independentes. A chave de Fonadas preserva o formato antigo para não duplicar publicações já registradas; Ao vivo usa um sufixo próprio. Backups incluem a categoria. As abas compartilham o limite total de armazenamento existente.
