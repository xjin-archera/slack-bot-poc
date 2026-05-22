/** @jsxImportSource chat */
import {
  Actions,
  Button,
  Card,
  CardText,
  Divider,
  LinkButton,
  Section,
} from "chat";

export function signInCard(signInUrl: string) {
  return (
    <Card
      title="Connect to Archera"
      subtitle="One-time sign-in. I use your Archera identity for every action."
    >
      <CardText>{`Click below to sign in. After Archera redirects you back, return to Slack and ask again.`}</CardText>
      <Divider />
      <Actions>
        <LinkButton url={signInUrl}>Sign in to Archera</LinkButton>
        <Button id="archera.signin.help">What does this connect to?</Button>
      </Actions>
    </Card>
  );
}

export function signedInConfirmationCard() {
  return (
    <Card title=":white_check_mark: Connected to Archera" subtitle="Your sign-in is active.">
      <CardText>{`Try asking me about your commitments, recommendations, or spend.`}</CardText>
    </Card>
  );
}

export function genericErrorCard(input: { title: string; detail: string }) {
  return (
    <Card title={`:warning: ${input.title}`} subtitle="Something went wrong.">
      <Section>{input.detail}</Section>
      <Divider />
      <Actions>
        <Button id="archera.signout">Sign out and retry</Button>
      </Actions>
    </Card>
  );
}
