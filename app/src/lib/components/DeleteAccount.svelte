<script lang="ts">
	import { resolve } from '$app/paths';
</script>

<section class="card" aria-labelledby="delete-account">
	<h2 id="delete-account">Delete your account</h2>
	<p class="hint">
		This removes your profile and takes you off every team. Your Discord account is not touched.
	</p>
	<form method="POST" action="{resolve('/account')}?/delete">
		<label>
			<input type="checkbox" name="confirm" value="yes" required />
			I understand that this can't be undone.
		</label>
		<button type="submit" class="button secondary small">Delete my account</button>
	</form>
</section>

<style>
	label {
		display: block;
		margin-bottom: 0.75rem;
	}
</style>
